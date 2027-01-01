import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// Source fetches check DNS before connecting; the test feed host never resolves for real.
vi.mock('node:dns/promises', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:dns/promises')>();
	const lookup = (async (host: string, options: unknown) =>
		host === 'feed.example.invalid'
			? [{ address: '93.184.215.14', family: 4 }]
			: actual.lookup(host, options as never)) as typeof actual.lookup;
	return { ...actual, lookup, default: { ...actual, lookup } };
});

describe.runIf(Boolean(process.env.DATABASE_URL))('ingestion run accounting (database)', () => {
	type Schema = typeof import('../src/lib/server/db/schema');
	let pipeline: typeof import('../src/lib/server/ingestion/pipeline');
	let schema: Schema;
	let database: (typeof import('../src/lib/server/db'))['db'];
	let eq: (typeof import('drizzle-orm'))['eq'];
	let desc: (typeof import('drizzle-orm'))['desc'];
	let inArray: (typeof import('drizzle-orm'))['inArray'];

	const tag = `acct-${Date.now()}`;
	const sourceIds: string[] = [];
	// url -> response body; a missing entry is a 404.
	const bodies = new Map<string, string>();

	beforeAll(async () => {
		pipeline = await import('../src/lib/server/ingestion/pipeline');
		schema = await import('../src/lib/server/db/schema');
		({ db: database } = await import('../src/lib/server/db'));
		({ eq, desc, inArray } = await import('drizzle-orm'));

		// AI enrichment is non-deterministic and would call out; keep it off.
		vi.stubEnv('OPENAI_API_KEY', '');
		vi.stubEnv('ANTHROPIC_API_KEY', '');
		vi.stubEnv('LLM_PROVIDER', 'none');
		const realFetch = globalThis.fetch;
		vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
			const url = new URL(input instanceof Request ? input.url : input.toString());
			if (url.hostname !== 'feed.example.invalid') return realFetch(input, init);
			const body = bodies.get(`${url.origin}${url.pathname}`);
			if (body === undefined) return new Response('not found', { status: 404 });
			return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
		});
	});

	afterEach(() => bodies.clear());

	afterAll(async () => {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		if (sourceIds.length) {
			await database.delete(schema.sources).where(inArray(schema.sources.id, sourceIds));
		}
	});

	async function insertSource(
		suffix: string,
		settings: Partial<typeof import('../src/lib/server/db/schema').sources.$inferInsert> = {}
	) {
		const fetchUrl = `https://feed.example.invalid/${tag}/${suffix}`;
		const [row] = await database
			.insert(schema.sources)
			.values({
				name: `${tag} ${suffix}`,
				slug: `${tag}-${suffix}`,
				sourceUrl: fetchUrl,
				fetchUrl,
				adapterType: 'api_json',
				adapterConfig: { items_path: 'items' },
				coils: ['funding'],
				status: 'active',
				enabled: true,
				fetchCadence: 'daily',
				nextCheckAt: new Date('2000-01-01T00:00:00Z'),
				...settings
			})
			.returning({ id: schema.sources.id });
		sourceIds.push(row!.id);
		return { id: row!.id, fetchUrl };
	}

	const grant = (suffix: string, description = 'Support for artists') => ({
		id: `grant-${suffix}`,
		title: `${tag} grant ${suffix}`,
		description,
		url: `https://funder.example.invalid/${tag}/${suffix}`,
		organization: 'Example Foundation',
		deadline: '2099-06-30'
	});

	const sourceRow = async (id: string) =>
		(await database.select().from(schema.sources).where(eq(schema.sources.id, id)))[0]!;

	it('keeps the content hash across a failed fetch', async () => {
		const source = await insertSource('hash');
		const body = JSON.stringify({ items: [grant('a')] });
		bodies.set(source.fetchUrl, body);
		expect((await pipeline.ingestSource(source.id)).success).toBe(true);
		const first = await sourceRow(source.id);
		expect(first.lastContentHash).toBeTruthy();

		bodies.delete(source.fetchUrl);
		expect((await pipeline.ingestSource(source.id)).success).toBe(false);

		bodies.set(source.fetchUrl, body);
		expect((await pipeline.ingestSource(source.id)).success).toBe(true);
		const [log] = await database
			.select({ contentChanged: schema.sourceFetchLog.contentChanged })
			.from(schema.sourceFetchLog)
			.where(eq(schema.sourceFetchLog.sourceId, source.id))
			.orderBy(desc(schema.sourceFetchLog.attemptedAt))
			.limit(1);
		const after = await sourceRow(source.id);
		// The feed never changed, so the source's "last changed" must not move.
		expect(log!.contentChanged).toBe(false);
		expect(after.lastContentHash).toBe(first.lastContentHash);
		expect(after.lastContentChangeAt).toEqual(first.lastContentChangeAt);
	});

	it('keeps every stage with the check it belongs to', async () => {
		const { getRecentSourceRuns, getStagesByRun } =
			await import('../src/lib/server/ingestion/source-runs');
		const source = await insertSource('stages');
		await pipeline.ingestSource(source.id);
		bodies.set(source.fetchUrl, JSON.stringify({ items: [grant('staged')] }));
		await pipeline.ingestSource(source.id);

		const [worked, failed] = await getRecentSourceRuns(source.id);
		const stages = await getStagesByRun([worked!.id, failed!.id]);
		const seen = (id: string) => stages.get(id)?.map(({ stage, status }) => `${stage} ${status}`);
		expect(new Set(seen(worked!.id)).size).toBeGreaterThan(5);
		expect(seen(worked!.id)![0]).toBe('fetch success');
		expect(seen(failed!.id)).toContain('fetch partial');
		expect(seen(failed!.id)).not.toContain('fetch success');
	});

	it('counts a response that cannot be parsed as a failed check', async () => {
		const source = await insertSource('parse');
		bodies.set(source.fetchUrl, 'null');
		await pipeline.ingestSource(source.id);
		const after = await sourceRow(source.id);
		expect(after.consecutiveFailureCount).toBe(1);
		expect(after.lastSuccessfulFetchAt).toBeNull();
		expect(after.healthStatus).not.toBe('healthy');
	});

	it('one item that cannot be saved does not block the items after it', async () => {
		const source = await insertSource('one-bad');
		// Postgres rejects \u0000 in jsonb, so the first item can never be saved.
		bodies.set(
			source.fetchUrl,
			JSON.stringify({ items: [grant('nul', 'bad \u0000 byte'), grant('ok')] })
		);
		const result = await pipeline.ingestSource(source.id);
		expect(result.errors.join(' ')).toContain('could not be saved');
		const saved = await database
			.select({ sourceItemId: schema.importedCandidates.sourceItemId })
			.from(schema.importedCandidates)
			.where(eq(schema.importedCandidates.sourceId, source.id));
		expect(saved.map((row) => row.sourceItemId)).toEqual(['grant-ok']);
	});

	it('records a run that throws as a failed check and closes its rows', async () => {
		const source = await insertSource('crash');
		bodies.set(source.fetchUrl, JSON.stringify({ items: [grant('ok')] }));
		// The lock check runs before each write; fail it once the run and batch exist.
		let checks = 0;
		const assertLockHeld = async () => {
			checks += 1;
			if (checks === 3) throw new Error('database went away');
		};
		await expect(pipeline.ingestSource(source.id, { assertLockHeld })).rejects.toThrow(
			'database went away'
		);
		const runs = await database
			.select({ status: schema.sourceRuns.status })
			.from(schema.sourceRuns)
			.where(eq(schema.sourceRuns.sourceId, source.id));
		const batches = await database
			.select({ status: schema.importBatches.status })
			.from(schema.importBatches)
			.where(eq(schema.importBatches.sourceId, source.id));
		expect(runs.map((run) => run.status)).toEqual(['failed']);
		expect(batches.map((batch) => batch.status)).not.toContain('running');
		const after = await sourceRow(source.id);
		expect(after.consecutiveFailureCount).toBe(1);
		expect(after.lastCheckedAt).not.toBeNull();
		// Otherwise the source is due again on every pass and starves the others.
		expect(after.nextCheckAt!.getTime()).toBeGreaterThan(Date.now());
	});

	it('keeps an import a reviewer archived out of the queue', async () => {
		const { archiveCandidate } = await import('../src/lib/server/import-candidates');
		const source = await insertSource('archived');
		bodies.set(source.fetchUrl, JSON.stringify({ items: [grant('p', 'Not for us.')] }));
		await pipeline.ingestSource(source.id);
		const candidates = () =>
			database
				.select({ id: schema.importedCandidates.id, status: schema.importedCandidates.status })
				.from(schema.importedCandidates)
				.where(eq(schema.importedCandidates.sourceId, source.id));
		const [queued] = await candidates();
		const reviewer = crypto.randomUUID();
		await database
			.insert(schema.user)
			.values({ id: reviewer, name: 'Reviewer', email: reviewer + '@example.test' });
		try {
			await archiveCandidate(queued!.id, reviewer);
			// The same unchanged item must not come back as new on the next run.
			bodies.set(source.fetchUrl, JSON.stringify({ items: [grant('p', 'Not for us.')] }));
			const again = await pipeline.ingestSource(source.id);
			expect(again.candidatesCreated).toBe(0);
			expect((await candidates()).map((row) => row.status)).toEqual(['archived']);
		} finally {
			await database.delete(schema.user).where(eq(schema.user.id, reviewer));
		}
	});

	it('leaves a new event that is over out of the queue and counts it, but keeps a queued one', async () => {
		const source = await insertSource('ended', {
			adapterType: 'ical_generic',
			adapterConfig: {},
			coils: ['events']
		});
		const event = (uid: string, start: string, end: string, extra = '') =>
			`BEGIN:VEVENT\nUID:${uid}\nSUMMARY:${tag} ${uid}\nDTSTART;VALUE=DATE:${start}\nDTEND;VALUE=DATE:${end}\n${extra}END:VEVENT\n`;
		const calendar = (...events: string[]) =>
			`BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:test\n${events.join('')}END:VCALENDAR\n`;
		const queue = async () =>
			(
				await database
					.select({
						uid: schema.importedCandidates.sourceItemId,
						status: schema.importedCandidates.status
					})
					.from(schema.importedCandidates)
					.where(eq(schema.importedCandidates.sourceId, source.id))
			)
				.map(({ uid, status }) => `${uid} ${status}`)
				.sort();
		const skipped = async () => {
			const [run] = await database
				.select({ metrics: schema.sourceRuns.metrics })
				.from(schema.sourceRuns)
				.where(eq(schema.sourceRuns.sourceId, source.id))
				.orderBy(desc(schema.sourceRuns.startedAt))
				.limit(1);
			return (run!.metrics as { endedEventsSkipped?: number }).endedEventsSkipped;
		};

		bodies.set(
			source.fetchUrl,
			calendar(
				event('over', '20200101', '20200103'),
				event('repeats', '20200101', '20200102', 'RRULE:FREQ=YEARLY\n'),
				event('running', '20200101', '20990101'),
				event('coming', '20990101', '20990102')
			)
		);
		const result = await pipeline.ingestSource(source.id);
		expect(result.success).toBe(true);
		expect(result.candidatesCreated).toBe(3);
		const queued = ['coming pending_review', 'repeats pending_review', 'running pending_review'];
		expect(await queue()).toEqual(queued);
		expect(await skipped()).toBe(1);

		// A queued event that the source now dates in the past stays with the reviewer.
		bodies.set(source.fetchUrl, calendar(event('coming', '20200201', '20200202')));
		await pipeline.ingestSource(source.id);
		expect(await queue()).toEqual(queued);
		expect(await skipped()).toBe(0);
	});

	it('keeps a feed event whose only date is when it was posted', async () => {
		const source = await insertSource('posted', {
			adapterType: 'rss_generic',
			adapterConfig: { fieldMap: { event_date: 'event_date' } },
			coils: ['events']
		});
		const event = (id: string, date = '') =>
			`<item><title>${tag} ${id}</title><guid>${id}</guid><link>https://funder.example.invalid/${tag}/${id}</link><pubDate>Wed, 01 Jan 2020 10:00:00 GMT</pubDate>${date}</item>`;
		bodies.set(
			source.fetchUrl,
			`<rss version="2.0"><channel><title>Example</title>${event('posted')}${event('dated', '<event_date>2020-02-01</event_date>')}</channel></rss>`
		);
		await pipeline.ingestSource(source.id);
		const saved = await database
			.select({ sourceItemId: schema.importedCandidates.sourceItemId })
			.from(schema.importedCandidates)
			.where(eq(schema.importedCandidates.sourceId, source.id));
		expect(saved.map((row) => row.sourceItemId)).toEqual(['posted']);
		const [run] = await database
			.select({ metrics: schema.sourceRuns.metrics })
			.from(schema.sourceRuns)
			.where(eq(schema.sourceRuns.sourceId, source.id));
		expect(run!.metrics).toMatchObject({ endedEventsSkipped: 1 });
	});

	it('spends no AI allowance on an item that will be left out', async () => {
		const source = await insertSource('ended-ai', {
			adapterType: 'ical_generic',
			adapterConfig: {
				aiEnrichment: { enabled: true, maxRecordsPerRun: 1, minDescriptionLength: 10 }
			},
			coils: ['events']
		});
		const event = (title: string, day: string) =>
			`BEGIN:VEVENT\nUID:${title}\nSUMMARY:${title} gathering\nDTSTART;VALUE=DATE:${day}\nDESCRIPTION:An example event\nEND:VEVENT\n`;
		// Calendars are read oldest first, so the past event is the first in line.
		bodies.set(
			source.fetchUrl,
			`BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:test\n${event('Bygone', '20200101')}${event('Upcoming', '20990101')}END:VCALENDAR\n`
		);
		const asked: string[] = [];
		const stubbed = globalThis.fetch;
		vi.stubEnv('LLM_PROVIDER', 'openai');
		vi.stubEnv('OPENAI_API_KEY', 'example');
		vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
			if (!String(input).startsWith('https://api.openai.com/')) return stubbed(input, init);
			asked.push(String(init?.body));
			return new Response('{}', { status: 400 });
		});
		try {
			await pipeline.ingestSource(source.id);
		} finally {
			vi.stubGlobal('fetch', stubbed);
			vi.stubEnv('LLM_PROVIDER', 'none');
			vi.stubEnv('OPENAI_API_KEY', '');
		}
		expect(asked).toHaveLength(1);
		expect(asked[0]).toContain('Upcoming');
	});

	const lastRun = async (sourceId: string) =>
		(
			await database
				.select()
				.from(schema.sourceRuns)
				.where(eq(schema.sourceRuns.sourceId, sourceId))
				.orderBy(desc(schema.sourceRuns.startedAt))
				.limit(1)
		)[0]!;
	const queue = async (sourceId: string) =>
		(
			await database
				.select()
				.from(schema.importedCandidates)
				.where(eq(schema.importedCandidates.sourceId, sourceId))
		).sort((left, right) => left.sourceItemId!.localeCompare(right.sourceItemId!));

	it('leaves new closed listings out, but updates the ones already brought in', async () => {
		const { approveCandidate } = await import('../src/lib/server/import-candidates');
		const source = await insertSource('closed');
		const list = (...items: object[]) => bodies.set(source.fetchUrl, JSON.stringify({ items }));
		const past = { deadline: '2020-06-30' };
		list(grant('open'), grant('published'), { ...grant('over'), ...past });
		expect((await pipeline.ingestSource(source.id)).candidatesCreated).toBe(2);
		expect((await queue(source.id)).map((row) => row.sourceItemId)).toEqual([
			'grant-open',
			'grant-published'
		]);
		expect((await lastRun(source.id)).metrics).toMatchObject({
			endedEventsSkipped: 0,
			closedListingsSkipped: 1,
			titlesSkipped: 0
		});

		const reviewer = crypto.randomUUID();
		await database
			.insert(schema.user)
			.values({ id: reviewer, name: 'Reviewer', email: reviewer + '@example.test' });
		try {
			await approveCandidate((await queue(source.id))[1]!.id, reviewer);
			list({ ...grant('open'), ...past }, { ...grant('published'), ...past });
			await pipeline.ingestSource(source.id);
			const rows = await queue(source.id);
			expect(rows.map((row) => [row.sourceItemId, row.status, row.dedupeResult])).toEqual(
				expect.arrayContaining([
					['grant-open', 'pending_review', 'new'],
					['grant-published', 'approved', 'new'],
					['grant-published', 'pending_review', 'update']
				])
			);
			expect(rows).toHaveLength(3);
			expect(rows[0]!.normalizedData).toMatchObject({ deadline: '2020-06-30T00:00:00.000Z' });
			expect((await lastRun(source.id)).metrics).toMatchObject({ closedListingsSkipped: 0 });
		} finally {
			await database
				.delete(schema.importedCandidates)
				.where(eq(schema.importedCandidates.sourceId, source.id));
			await database
				.delete(schema.funding)
				.where(eq(schema.funding.title, grant('published').title));
			await database.delete(schema.user).where(eq(schema.user.id, reviewer));
		}
	});

	it('leaves out new items by title, but updates one already brought in', async () => {
		const source = await insertSource('titles', {
			adapterConfig: { items_path: 'items', skipTitles: ['CANCELED'] }
		});
		const list = (...items: object[]) => bodies.set(source.fetchUrl, JSON.stringify({ items }));
		list(grant('kept'), { ...grant('cut'), title: `Canceled: ${tag} grant cut` });
		await pipeline.ingestSource(source.id);
		expect((await queue(source.id)).map((row) => row.sourceItemId)).toEqual(['grant-kept']);
		expect((await lastRun(source.id)).metrics).toMatchObject({ titlesSkipped: 1 });

		list({ ...grant('kept'), title: `Canceled: ${tag} grant kept` });
		await pipeline.ingestSource(source.id);
		const [row] = await queue(source.id);
		expect(row!.normalizedData).toMatchObject({ title: `Canceled: ${tag} grant kept` });
		expect((await lastRun(source.id)).metrics).toMatchObject({ titlesSkipped: 0 });
	});

	it('keeps descriptions to the listing text without reopening rejected listings', async () => {
		const { sourceChangeHash } = await import('../src/lib/server/ingestion/dedupe');
		const source = await insertSource('text');
		const description = 'Support for artists. Email: grants@example.org';
		bodies.set(source.fetchUrl, JSON.stringify({ items: [grant('t', description)] }));
		await pipeline.ingestSource(source.id);
		const [row] = await queue(source.id);
		const saved = row!.normalizedData as Parameters<typeof sourceChangeHash>[0];
		expect(saved.description).toBe('Support for artists.');

		// The version as an earlier import saved it.
		await database
			.update(schema.importedCandidates)
			.set({ status: 'rejected', sourceContentHash: sourceChangeHash({ ...saved, description }) })
			.where(eq(schema.importedCandidates.id, row!.id));
		expect((await pipeline.ingestSource(source.id)).candidatesCreated).toBe(0);
		expect(await queue(source.id)).toHaveLength(1);
	});

	it('records a calendar with no events as a check that worked', async () => {
		const source = await insertSource('no-events', {
			adapterType: 'ical_generic',
			adapterConfig: {},
			coils: ['events']
		});
		bodies.set(
			source.fetchUrl,
			'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:test\r\nEND:VCALENDAR\r\n'
		);
		expect(await pipeline.ingestSource(source.id)).toMatchObject({ success: true, errors: [] });
		expect(await lastRun(source.id)).toMatchObject({ status: 'completed', itemsFetched: 0 });
		for (const body of ['', '<!doctype html><title>Calendar</title>']) {
			bodies.set(source.fetchUrl, body);
			expect((await pipeline.ingestSource(source.id)).success).toBe(false);
		}
	});
});
