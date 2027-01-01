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

describe.runIf(Boolean(process.env.DATABASE_URL))('source change detection (database)', () => {
	type Pipeline = typeof import('../src/lib/server/ingestion/pipeline');
	type Schema = typeof import('../src/lib/server/db/schema');
	let pipeline: Pipeline;
	let schema: Schema;
	let approveCandidate: (typeof import('../src/lib/server/import-candidates'))['approveCandidate'];
	let database: (typeof import('../src/lib/server/db'))['db'];
	let eq: (typeof import('drizzle-orm'))['eq'];
	let inArray: (typeof import('drizzle-orm'))['inArray'];

	const tag = `change-test-${Date.now()}`;
	const sourceIds: string[] = [];
	const feeds = new Map<string, unknown[]>();

	beforeAll(async () => {
		pipeline = await import('../src/lib/server/ingestion/pipeline');
		schema = await import('../src/lib/server/db/schema');
		({ approveCandidate } = await import('../src/lib/server/import-candidates'));
		({ db: database } = await import('../src/lib/server/db'));
		({ eq, inArray } = await import('drizzle-orm'));

		// AI enrichment is non-deterministic and would call out; keep it off.
		vi.stubEnv('OPENAI_API_KEY', '');
		vi.stubEnv('ANTHROPIC_API_KEY', '');
		vi.stubEnv('LLM_PROVIDER', 'none');
		// Serve the test feeds; everything else goes to the real fetch.
		const realFetch = globalThis.fetch;
		vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
			const href = input instanceof Request ? input.url : input.toString();
			const url = new URL(href);
			if (url.hostname !== 'feed.example.invalid') return realFetch(input, init);
			const items = feeds.get(`${url.origin}${url.pathname}`);
			if (!items) return new Response('not found', { status: 404 });
			return new Response(JSON.stringify({ items }), {
				status: 200,
				headers: { 'content-type': 'application/json' }
			});
		});
	});

	afterEach(() => {
		feeds.clear();
	});

	afterAll(async () => {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		if (!sourceIds.length) return;
		const canonical = await database
			.select({
				id: schema.canonicalRecords.id,
				publishedRecordId: schema.canonicalRecords.publishedRecordId
			})
			.from(schema.canonicalRecords)
			.where(inArray(schema.canonicalRecords.primarySourceId, sourceIds));
		await database.delete(schema.sources).where(inArray(schema.sources.id, sourceIds));
		if (canonical.length) {
			await database.delete(schema.funding).where(
				inArray(
					schema.funding.id,
					canonical.map((row) => row.publishedRecordId)
				)
			);
			await database.delete(schema.canonicalRecords).where(
				inArray(
					schema.canonicalRecords.id,
					canonical.map((row) => row.id)
				)
			);
		}
	});

	async function insertFundingSource(suffix: string) {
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
				enabled: true
			})
			.returning({ id: schema.sources.id });
		sourceIds.push(row!.id);
		return { id: row!.id, fetchUrl };
	}

	function grant(suffix: string, description: string) {
		return {
			id: `grant-${suffix}`,
			title: `${tag} grant ${suffix}`,
			description,
			url: `https://funder.example.invalid/${tag}/${suffix}`,
			organization: 'Example Foundation',
			deadline: '2099-06-30'
		};
	}

	async function candidatesOf(sourceId: string) {
		return database
			.select({
				id: schema.importedCandidates.id,
				status: schema.importedCandidates.status,
				dedupeResult: schema.importedCandidates.dedupeResult,
				sourceContentHash: schema.importedCandidates.sourceContentHash
			})
			.from(schema.importedCandidates)
			.where(eq(schema.importedCandidates.sourceId, sourceId))
			.orderBy(schema.importedCandidates.importedAt);
	}

	async function linkOf(sourceId: string) {
		const [link] = await database
			.select({
				id: schema.sourceRecordLinks.id,
				contentHash: schema.sourceRecordLinks.contentHash
			})
			.from(schema.sourceRecordLinks)
			.where(eq(schema.sourceRecordLinks.sourceId, sourceId));
		return link;
	}

	async function setStatus(id: string, status: 'needs_info' | 'rejected') {
		await database
			.update(schema.importedCandidates)
			.set({ status })
			.where(eq(schema.importedCandidates.id, id));
	}

	it('enriches the next waiting item once when the first run reaches its budget', async () => {
		const source = await insertFundingSource('model-budget');
		await database
			.update(schema.sources)
			.set({
				adapterConfig: {
					items_path: 'items',
					aiEnrichment: { enabled: true, minDescriptionLength: 1, maxRecordsPerRun: 1 }
				}
			})
			.where(eq(schema.sources.id, source.id));
		feeds.set(
			source.fetchUrl,
			['alpha', 'beta', 'staff'].map((id) => ({
				...grant(id, 'Support for local artists'),
				organization: null
			}))
		);
		const llm = await import('../src/lib/server/llm');
		const generate = vi.spyOn(llm, 'generateStructured').mockResolvedValue({
			data: {
				fieldSuggestions: [{ field: 'funder_name', value: 'Arts Council', confidence: 0.99 }]
			},
			provider: 'openai',
			model: 'gpt-5-mini',
			usage: { inputTokens: 10, outputTokens: 10 }
		});
		vi.stubEnv('LLM_PROVIDER', 'openai');
		vi.stubEnv('OPENAI_API_KEY', 'test-key');
		try {
			generate.mockRejectedValueOnce(new Error('Provider unavailable'));
			const first = await pipeline.ingestSource(source.id);
			expect(first.candidatesCreated).toBe(3);
			const { updateCandidateEntityLinks } = await import('../src/lib/server/import-candidates');
			const staff = (await candidatesOf(source.id))[2]!;
			await updateCandidateEntityLinks(staff.id, { organizationName: 'Staff choice' });
			for (const calls of [2, 3, 3]) {
				const result = await pipeline.ingestSource(source.id);
				expect(result.success).toBe(true);
				expect(generate).toHaveBeenCalledTimes(calls);
			}
			expect(generate.mock.calls[0]![0].input).toContain('grant-alpha');
			expect(generate.mock.calls[2]![0].input).toContain('grant-beta');
			const queued = await candidatesOf(source.id);
			expect(queued.map((row) => row.status)).toEqual([
				'pending_review',
				'pending_review',
				'pending_review'
			]);
			const rows = await database
				.select()
				.from(schema.importedCandidates)
				.where(eq(schema.importedCandidates.sourceId, source.id));
			expect(rows.find((r) => r.id === staff.id)?.normalizedData).toMatchObject({
				organization_name: 'Staff choice'
			});
			const { contentFingerprint } = await import('../src/lib/server/ingestion/dedupe');
			for (const row of rows.filter((r) => r.id !== staff.id)) {
				expect(row.normalizedData).toMatchObject({ funder_name: 'Arts Council' });
				expect(row.contentFingerprint).toBe(
					contentFingerprint(row.normalizedData as Parameters<typeof contentFingerprint>[0])
				);
			}
		} finally {
			generate.mockRestore();
			vi.stubEnv('OPENAI_API_KEY', '');
			vi.stubEnv('LLM_PROVIDER', 'none');
		}
	});

	it('still knows a grant imported when a missing deadline was stored as rolling', async () => {
		const source = await insertFundingSource('legacy-rolling');
		feeds.set(source.fetchUrl, [{ ...grant('r', 'No closing date.'), deadline: null }]);
		await pipeline.ingestSource(source.id);
		const [created] = await candidatesOf(source.id);
		await approveCandidate(created!.id, null);

		// What the import before this one stored for the same listing.
		const { sourceChangeHash } = await import('../src/lib/server/ingestion/dedupe');
		const [{ data } = { data: null }] = await database
			.select({ data: schema.importedCandidates.normalizedData })
			.from(schema.importedCandidates)
			.where(eq(schema.importedCandidates.id, created!.id));
		expect(data).toMatchObject({ is_rolling: false });
		await database
			.update(schema.sourceRecordLinks)
			.set({
				contentHash: sourceChangeHash({
					...(data as Parameters<typeof sourceChangeHash>[0]),
					is_rolling: true
				} as Parameters<typeof sourceChangeHash>[0])
			})
			.where(eq(schema.sourceRecordLinks.sourceId, source.id));

		const again = await pipeline.ingestSource(source.id);
		expect(again.candidatesCreated).toBe(0);
		expect(await candidatesOf(source.id)).toHaveLength(1);
	});

	it('queues a changed item as an update and leaves unchanged or rejected versions alone', async () => {
		const source = await insertFundingSource('lifecycle');
		feeds.set(source.fetchUrl, [grant('a', 'First description.')]);

		const first = await pipeline.ingestSource(source.id);
		expect(first.candidatesCreated).toBe(1);
		const [created] = await candidatesOf(source.id);
		expect(created).toMatchObject({ status: 'pending_review', dedupeResult: 'new' });
		expect(created!.sourceContentHash).toBeTruthy();

		await approveCandidate(created!.id, null);
		expect((await linkOf(source.id))?.contentHash).toBe(created!.sourceContentHash);

		// Unchanged: a duplicate, nothing new to review.
		const unchanged = await pipeline.ingestSource(source.id);
		expect(unchanged.candidatesCreated).toBe(0);
		expect(await candidatesOf(source.id)).toHaveLength(1);

		// Changed: a new open row; the approved row stays as history.
		feeds.set(source.fetchUrl, [grant('a', 'Second description.')]);
		const changed = await pipeline.ingestSource(source.id);
		expect(changed.candidatesCreated).toBe(1);
		const afterChange = await candidatesOf(source.id);
		expect(afterChange).toHaveLength(2);
		expect(afterChange[0]!.status).toBe('auto_approved');
		expect(afterChange[1]).toMatchObject({ status: 'pending_review', dedupeResult: 'update' });
		expect(afterChange[1]!.sourceContentHash).not.toBe(created!.sourceContentHash);

		// The same change again keeps the reviewer's needs_info state.
		await setStatus(afterChange[1]!.id, 'needs_info');
		const repeated = await pipeline.ingestSource(source.id);
		expect(repeated.candidatesCreated).toBe(0);
		const afterRepeat = await candidatesOf(source.id);
		expect(afterRepeat).toHaveLength(2);
		expect(afterRepeat[1]!.status).toBe('needs_info');

		// A rejected version does not come back.
		await setStatus(afterChange[1]!.id, 'rejected');
		const rejected = await pipeline.ingestSource(source.id);
		expect(rejected.candidatesCreated).toBe(0);
		expect(await candidatesOf(source.id)).toHaveLength(2);

		// A further change does.
		feeds.set(source.fetchUrl, [grant('a', 'Third description.')]);
		const third = await pipeline.ingestSource(source.id);
		expect(third.candidatesCreated).toBe(1);
		const afterThird = await candidatesOf(source.id);
		expect(afterThird).toHaveLength(3);
		expect(afterThird[2]).toMatchObject({ status: 'pending_review', dedupeResult: 'update' });
	});

	it('records a baseline for links published before change detection', async () => {
		const source = await insertFundingSource('legacy');
		feeds.set(source.fetchUrl, [grant('b', 'Original description.')]);

		await pipeline.ingestSource(source.id);
		const [created] = await candidatesOf(source.id);
		await approveCandidate(created!.id, null);

		const link = await linkOf(source.id);
		await database
			.update(schema.sourceRecordLinks)
			.set({ contentHash: null })
			.where(eq(schema.sourceRecordLinks.id, link!.id));

		const run = await pipeline.ingestSource(source.id);
		expect(run.candidatesCreated).toBe(0);
		expect((await linkOf(source.id))?.contentHash).toBe(created!.sourceContentHash);

		feeds.set(source.fetchUrl, [grant('b', 'Edited description.')]);
		const changed = await pipeline.ingestSource(source.id);
		expect(changed.candidatesCreated).toBe(1);
		expect((await candidatesOf(source.id)).at(-1)?.dedupeResult).toBe('update');
	});

	it('keeps a rejected version out even when the source reverts to it', async () => {
		const source = await insertFundingSource('revert');
		feeds.set(source.fetchUrl, [grant('c', 'Version A.')]);
		await pipeline.ingestSource(source.id);
		const [versionA] = await candidatesOf(source.id);
		await setStatus(versionA!.id, 'rejected');

		feeds.set(source.fetchUrl, [grant('c', 'Version B.')]);
		await pipeline.ingestSource(source.id);
		const [, versionB] = await candidatesOf(source.id);
		expect(versionB).toMatchObject({ status: 'pending_review' });

		feeds.set(source.fetchUrl, [grant('c', 'Version A.')]);
		const reverted = await pipeline.ingestSource(source.id);
		expect(reverted.candidatesCreated).toBe(0);
		const rows = await candidatesOf(source.id);
		expect(rows).toHaveLength(2);
		expect(rows[1]!.sourceContentHash).toBe(versionB!.sourceContentHash);
	});

	it('archives a waiting update when the source goes back to the published version', async () => {
		const source = await insertFundingSource('withdrawn-change');
		feeds.set(source.fetchUrl, [grant('i', 'Version A.')]);
		await pipeline.ingestSource(source.id);
		const [versionA] = await candidatesOf(source.id);
		await approveCandidate(versionA!.id, null);

		feeds.set(source.fetchUrl, [grant('i', 'Version B.')]);
		await pipeline.ingestSource(source.id);
		const versionB = (await candidatesOf(source.id)).at(-1)!;
		expect(versionB).toMatchObject({ status: 'pending_review', dedupeResult: 'update' });

		feeds.set(source.fetchUrl, [grant('i', 'Version A.')]);
		const reverted = await pipeline.ingestSource(source.id);
		expect(reverted.candidatesCreated).toBe(0);
		const [retired] = await database
			.select({
				status: schema.importedCandidates.status,
				reviewNotes: schema.importedCandidates.reviewNotes
			})
			.from(schema.importedCandidates)
			.where(eq(schema.importedCandidates.id, versionB.id));
		expect(retired!.status).toBe('archived');
		expect(retired!.reviewNotes).toMatch(/Superseded/);

		// The same change again is queued afresh, not blocked as rejected.
		feeds.set(source.fetchUrl, [grant('i', 'Version B.')]);
		const again = await pipeline.ingestSource(source.id);
		expect(again.candidatesCreated).toBe(1);
		expect((await candidatesOf(source.id)).at(-1)).toMatchObject({
			status: 'pending_review',
			dedupeResult: 'update'
		});
	});

	it('archives a change that the same feed withdraws further down', async () => {
		const source = await insertFundingSource('withdrawn-same-feed');
		feeds.set(source.fetchUrl, [grant('sf', 'Version A.')]);
		await pipeline.ingestSource(source.id);
		const [versionA] = await candidatesOf(source.id);
		await approveCandidate(versionA!.id, null);

		feeds.set(source.fetchUrl, [grant('sf', 'Version B.'), grant('sf', 'Version A.')]);
		await pipeline.ingestSource(source.id);
		const rows = await candidatesOf(source.id);
		expect(rows.map((row) => row.status).sort()).toEqual(['archived', 'auto_approved']);
	});

	it('archives a waiting update with no stored hash when the source reverts', async () => {
		const source = await insertFundingSource('withdrawn-legacy');
		feeds.set(source.fetchUrl, [grant('lr', 'Version A.')]);
		await pipeline.ingestSource(source.id);
		const [versionA] = await candidatesOf(source.id);
		await approveCandidate(versionA!.id, null);

		feeds.set(source.fetchUrl, [grant('lr', 'Version B.')]);
		await pipeline.ingestSource(source.id);
		const versionB = (await candidatesOf(source.id)).at(-1)!;
		// Candidates queued before change detection carry no source hash.
		await database
			.update(schema.importedCandidates)
			.set({ sourceContentHash: null })
			.where(eq(schema.importedCandidates.id, versionB.id));

		feeds.set(source.fetchUrl, [grant('lr', 'Version A.')]);
		await pipeline.ingestSource(source.id);
		const [retired] = await database
			.select({ status: schema.importedCandidates.status })
			.from(schema.importedCandidates)
			.where(eq(schema.importedCandidates.id, versionB.id));
		expect(retired!.status).toBe('archived');
	});

	it('never turns new-only approval into an update after finding a late match', async () => {
		const first = await insertFundingSource('first-source');
		const other = await insertFundingSource('other-source');
		const item = grant('same', 'Funding for youth.');
		feeds.set(first.fetchUrl, [item]);
		await pipeline.ingestSource(first.id);
		await approveCandidate((await candidatesOf(first.id))[0]!.id, null);
		await database
			.update(schema.sources)
			.set({ dedupeStrategies: ['external_id'] })
			.where(eq(schema.sources.id, other.id));
		feeds.set(other.fetchUrl, [{ ...item, id: 'different' }]);
		await pipeline.ingestSource(other.id);
		const [candidate] = await candidatesOf(other.id);
		expect(candidate?.dedupeResult).toBe('new');
		await expect(approveCandidate(candidate!.id, null, { automatic: true })).resolves.toBeNull();
		await expect(approveCandidate(candidate!.id, null, { bulk: true })).resolves.toBeNull();
		expect(await linkOf(other.id)).toBeUndefined();
		expect((await candidatesOf(other.id))[0]?.status).toBe('pending_review');
	});

	it('leaves an opportunity that closed while waiting for review and still publishes the next valid one', async () => {
		const source = await insertFundingSource('expired-then-valid');
		await database
			.update(schema.sources)
			.set({ autoApprove: true, reviewRequired: false, confidenceScore: 5 })
			.where(eq(schema.sources.id, source.id));
		feeds.set(source.fetchUrl, [grant('expired', 'Open at first.')]);
		await pipeline.ingestSource(source.id);
		feeds.set(source.fetchUrl, [
			{ ...grant('expired', 'Past deadline.'), deadline: '2000-04-10' },
			grant('valid', 'Still open.')
		]);
		const result = await pipeline.ingestSource(source.id, { enableAutoApprove: true });
		expect(result).toMatchObject({ success: true, candidatesCreated: 2, autoApprovedCount: 1 });
		const rows = await candidatesOf(source.id);
		expect(rows.map((row) => row.status)).toEqual(['pending_review', 'auto_approved']);
		await expect(approveCandidate(rows[0]!.id, null)).rejects.toThrow(/deadline has passed/);
	});

	it('retries automatic approval for an unchanged item still waiting for review', async () => {
		const source = await insertFundingSource('auto-retry');
		await database
			.update(schema.sources)
			.set({ autoApprove: true, reviewRequired: false, confidenceScore: 5 })
			.where(eq(schema.sources.id, source.id));
		feeds.set(source.fetchUrl, [grant('j', 'Waiting.'), grant('k', 'Asked about.')]);

		// Automatic publishing off (or a failed attempt): both stay waiting.
		await pipeline.ingestSource(source.id);
		const queued = await candidatesOf(source.id);
		expect(queued.map((row) => row.status)).toEqual(['pending_review', 'pending_review']);
		await setStatus(queued[1]!.id, 'needs_info');

		const retried = await pipeline.ingestSource(source.id, { enableAutoApprove: true });
		expect(retried.candidatesCreated).toBe(0);
		expect(retried.autoApprovedCount).toBe(1);
		const rows = await candidatesOf(source.id);
		expect(rows.map((row) => row.status)).toEqual(['auto_approved', 'needs_info']);
	});

	it('judges a retried automatic approval on the saved item, not this run', async () => {
		const source = await insertFundingSource('auto-retry-flagged');
		await database
			.update(schema.sources)
			.set({ autoApprove: true, reviewRequired: false, confidenceScore: 5 })
			.where(eq(schema.sources.id, source.id));
		feeds.set(source.fetchUrl, [grant('l', 'Flagged when queued.')]);
		await pipeline.ingestSource(source.id);
		const [queued] = await candidatesOf(source.id);
		// An earlier enrichment found a conflict this run's preview does not.
		await database
			.update(schema.importedCandidates)
			.set({
				qualityFlags: [
					{ code: 'ai_detected_conflict', severity: 'warning', message: 'Dates disagree' }
				]
			})
			.where(eq(schema.importedCandidates.id, queued!.id));

		const retried = await pipeline.ingestSource(source.id, { enableAutoApprove: true });
		expect(retried.autoApprovedCount).toBe(0);
		expect((await candidatesOf(source.id))[0]!.status).toBe('pending_review');
	});

	it('keeps the review state of items queued before change detection', async () => {
		const source = await insertFundingSource('legacy-open');
		feeds.set(source.fetchUrl, [grant('d', 'Waiting for review.')]);
		await pipeline.ingestSource(source.id);
		const [queued] = await candidatesOf(source.id);
		await database
			.update(schema.importedCandidates)
			.set({
				sourceContentHash: null,
				// AI enrichment can give a different fingerprint for unchanged content.
				contentFingerprint: 'fingerprint-from-an-earlier-enrichment',
				status: 'needs_info',
				reviewNotes: 'Ask the funder'
			})
			.where(eq(schema.importedCandidates.id, queued!.id));

		const run = await pipeline.ingestSource(source.id);
		expect(run.candidatesCreated).toBe(0);
		const [row] = await database
			.select({
				status: schema.importedCandidates.status,
				reviewNotes: schema.importedCandidates.reviewNotes,
				sourceContentHash: schema.importedCandidates.sourceContentHash
			})
			.from(schema.importedCandidates)
			.where(eq(schema.importedCandidates.id, queued!.id));
		expect(row).toEqual({
			status: 'needs_info',
			reviewNotes: 'Ask the funder',
			sourceContentHash: queued!.sourceContentHash
		});
	});

	it('detects changes to items without a source id, and changes in letter case', async () => {
		const source = await insertFundingSource('no-id');
		const { id: _id, ...withoutId } = grant('e', 'Apply at the portal.');
		feeds.set(source.fetchUrl, [withoutId]);
		await pipeline.ingestSource(source.id);
		const [created] = await candidatesOf(source.id);
		await approveCandidate(created!.id, null);

		const unchanged = await pipeline.ingestSource(source.id);
		expect(unchanged.candidatesCreated).toBe(0);

		feeds.set(source.fetchUrl, [{ ...withoutId, description: 'Apply at the Portal.' }]);
		const changed = await pipeline.ingestSource(source.id);
		expect(changed.candidatesCreated).toBe(1);
		expect((await candidatesOf(source.id)).at(-1)?.dedupeResult).toBe('update');
	});

	it('does not automatically republish a listing someone unpublished', async () => {
		const source = await insertFundingSource('withdrawn');
		feeds.set(source.fetchUrl, [grant('f', 'Before.')]);
		await pipeline.ingestSource(source.id);
		const [created] = await candidatesOf(source.id);
		await approveCandidate(created!.id, null);
		const [canonical] = await database
			.select({ publishedRecordId: schema.canonicalRecords.publishedRecordId })
			.from(schema.canonicalRecords)
			.where(eq(schema.canonicalRecords.primarySourceId, source.id));
		await database
			.update(schema.funding)
			.set({ status: 'draft' })
			.where(eq(schema.funding.id, canonical!.publishedRecordId));

		feeds.set(source.fetchUrl, [grant('f', 'After.')]);
		await pipeline.ingestSource(source.id);
		const update = (await candidatesOf(source.id)).at(-1)!;
		expect(update.dedupeResult).toBe('update');

		expect(await approveCandidate(update.id, null, { automatic: true })).toBeNull();
		const [listing] = await database
			.select({ status: schema.funding.status, description: schema.funding.description })
			.from(schema.funding)
			.where(eq(schema.funding.id, canonical!.publishedRecordId));
		expect(listing).toEqual({ status: 'draft', description: 'Before.' });
		const [still] = await candidatesOf(source.id).then((rows) =>
			rows.filter((row) => row.id === update.id)
		);
		expect(still!.status).toBe('pending_review');
	});

	it('refreshes the waiting candidate for an item without a source id', async () => {
		const source = await insertFundingSource('no-id-open');
		const { id: _id, ...withoutId } = grant('g', 'Draft call.');
		feeds.set(source.fetchUrl, [withoutId]);
		await pipeline.ingestSource(source.id);
		feeds.set(source.fetchUrl, [{ ...withoutId, description: 'Final call.' }]);
		await pipeline.ingestSource(source.id);
		const rows = await candidatesOf(source.id);
		expect(rows).toHaveLength(1);
		expect(rows[0]!.status).toBe('pending_review');
	});

	it('leaves automatic approval to reviewers and legacy listings to review', async () => {
		const source = await insertFundingSource('automatic');
		feeds.set(source.fetchUrl, [grant('h', 'One.')]);
		await pipeline.ingestSource(source.id);
		const [created] = await candidatesOf(source.id);
		await setStatus(created!.id, 'needs_info');
		expect(await approveCandidate(created!.id, null, { automatic: true })).toBeNull();
		expect((await candidatesOf(source.id))[0]!.status).toBe('needs_info');

		await approveCandidate(created!.id, null);
		const [canonical] = await database
			.select({ id: schema.canonicalRecords.id })
			.from(schema.canonicalRecords)
			.where(eq(schema.canonicalRecords.primarySourceId, source.id));
		await database
			.update(schema.canonicalRecords)
			.set({ sourceSnapshot: {} })
			.where(eq(schema.canonicalRecords.id, canonical!.id));
		feeds.set(source.fetchUrl, [grant('h', 'Two.')]);
		await pipeline.ingestSource(source.id);
		const update = (await candidatesOf(source.id)).at(-1)!;
		expect(update.dedupeResult).toBe('update');
		expect(await approveCandidate(update.id, null, { automatic: true })).toBeNull();
	});

	describe('shouldAutoApproveCandidate', () => {
		const trusted = {
			autoApprove: true,
			reviewRequired: false,
			autoApplyUpdates: false,
			confidenceScore: 5
		};
		const on = { enableAutoApprove: true };

		function candidate(
			overrides: {
				result?: 'new' | 'update' | 'duplicate' | 'ambiguous';
				sourceLink?: { id: string; contentHash: string | null } | null;
				overall?: number;
				flags?: Array<{ code: string; severity: 'info' | 'warning' | 'error' }>;
				positionalId?: boolean;
			} = {}
		) {
			return {
				positionalId: overrides.positionalId,
				dedupe: {
					result: overrides.result ?? 'new',
					matches: [],
					sourceLink: overrides.sourceLink ?? null
				},
				confidence: { overall: overrides.overall ?? 0.9 },
				qualityFlags: overrides.flags ?? []
			} as unknown as Parameters<Pipeline['shouldAutoApproveCandidate']>[1];
		}

		it('publishes new items from a trusted source', () => {
			expect(pipeline.shouldAutoApproveCandidate(trusted, candidate(), on)).toBe(true);
			expect(pipeline.shouldAutoApproveCandidate(trusted, candidate(), {})).toBe(false);
			expect(
				pipeline.shouldAutoApproveCandidate({ ...trusted, confidenceScore: 3 }, candidate(), on)
			).toBe(false);
			expect(pipeline.shouldAutoApproveCandidate(trusted, candidate({ overall: 0.5 }), on)).toBe(
				false
			);
		});

		it('sends flagged items to review', () => {
			expect(
				pipeline.shouldAutoApproveCandidate(
					trusted,
					candidate({ flags: [{ code: 'ai_detected_conflict', severity: 'warning' }] }),
					on
				)
			).toBe(false);
			expect(
				pipeline.shouldAutoApproveCandidate(
					trusted,
					candidate({ flags: [{ code: 'anything', severity: 'error' }] }),
					on
				)
			).toBe(false);
		});

		it('applies updates only to the source’s own items when allowed', () => {
			const ownLink = { id: 'link', contentHash: 'old' };
			expect(
				pipeline.shouldAutoApproveCandidate(
					trusted,
					candidate({ result: 'update', sourceLink: ownLink }),
					on
				)
			).toBe(false);
			const applyUpdates = { ...trusted, autoApplyUpdates: true };
			expect(
				pipeline.shouldAutoApproveCandidate(
					applyUpdates,
					candidate({ result: 'update', sourceLink: ownLink }),
					on
				)
			).toBe(true);
			expect(
				pipeline.shouldAutoApproveCandidate(applyUpdates, candidate({ result: 'update' }), on)
			).toBe(false);
			// A CSV row number is not a stable identity.
			expect(
				pipeline.shouldAutoApproveCandidate(
					applyUpdates,
					candidate({ result: 'update', sourceLink: ownLink, positionalId: true }),
					on
				)
			).toBe(false);
			expect(
				pipeline.shouldAutoApproveCandidate(applyUpdates, candidate({ result: 'ambiguous' }), on)
			).toBe(false);
		});
	});
});
