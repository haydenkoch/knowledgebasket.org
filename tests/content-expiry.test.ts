import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeFundingApplicationStatus } from '$lib/utils/funding-status';
import { buildModerationFields, resolveEditedStatus } from '$lib/server/admin-content';
import { deadlineCutoff, deadlineDaysLeft, isDeadlinePast } from '$lib/utils/deadline';

const removeDocument = vi.fn(async () => {});
const removeDocuments = vi.fn(async (_scope: string, _ids: string[]) => {});
const indexDocument = vi.fn(async (_scope: string, _doc: { id: string }, _options?: unknown) => {});
vi.mock('../src/lib/server/meilisearch', () => ({
	removeDocument,
	removeDocuments,
	indexDocument
}));

// Drop any queued one-off behaviour a failed test left behind.
beforeEach(() => {
	for (const mock of [removeDocument, removeDocuments, indexDocument]) {
		mock.mockReset();
		mock.mockImplementation(async () => {});
	}
});

describe('deadlineCutoff', () => {
	it.each([
		// Date-only deadlines stay open through the end of the Pacific day.
		['1989-01-10T00:00:00Z', '1989-01-11T08:00:00.000Z'],
		['1989-07-10T00:00:00Z', '1989-07-11T07:00:00.000Z'],
		['1989-01-10T08:00:00Z', '1989-01-11T08:00:00.000Z'],
		// Older CSV imports stored date-only deadlines at noon UTC.
		['1989-01-10T12:00:00Z', '1989-01-11T08:00:00.000Z'],
		['1989-01-31T00:00:00Z', '1989-02-01T08:00:00.000Z'],
		// Spring-forward day: the next midnight is PDT.
		['2026-03-08T00:00:00Z', '2026-03-09T07:00:00.000Z'],
		// A deadline with a time of day closes at that moment.
		['1989-01-10T23:59:00Z', '1989-01-10T23:59:00.000Z'],
		['1989-01-10T12:30:00Z', '1989-01-10T12:30:00.000Z']
	])('closes %s at %s', (deadline, expected) => {
		expect(deadlineCutoff(new Date(deadline)).toISOString()).toBe(expected);
	});

	it('treats a deadline as open for the rest of its day', () => {
		const now = new Date('2026-12-02T20:00:00Z');
		expect(isDeadlinePast('2026-12-02', now)).toBe(false);
		expect(isDeadlinePast('2026-12-01', now)).toBe(true);
		expect(isDeadlinePast(null, now)).toBe(false);
		expect(isDeadlinePast('not a date', now)).toBe(false);
	});

	it.each([
		// 18:00 Pacific on Dec 13.
		['2026-12-14T18:30:00Z', '2026-12-14T02:00:00Z', 1],
		['2026-12-14T00:00:00Z', '2026-12-14T02:00:00Z', 1],
		['2026-12-13T00:00:00Z', '2026-12-14T02:00:00Z', 0],
		['2026-12-13T07:59:00Z', '2026-12-14T02:00:00Z', null],
		['2026-12-20T00:00:00Z', '2026-12-14T02:00:00Z', 7]
	])('counts Pacific days from %s at %s as %s', (deadline, now, expected) => {
		expect(deadlineDaysLeft(new Date(deadline), new Date(now))).toBe(expected);
	});
});

describe('resolveEditedStatus', () => {
	it('keeps a listing closed when it closed while the editor had it open', () => {
		expect(resolveEditedStatus('published', 'closed', 'published')).toBe('closed');
	});

	it('reopens a closed listing when the editor chooses Published', () => {
		expect(resolveEditedStatus('published', 'closed', 'closed')).toBe('published');
	});

	it('leaves other saves alone', () => {
		expect(resolveEditedStatus('draft', 'closed', 'published')).toBe('draft');
		expect(resolveEditedStatus('published', 'published', 'published')).toBe('published');
	});
});

describe('normalizeFundingApplicationStatus', () => {
	it.each([
		['open', 'open'],
		['Open', 'open'],
		[' OPEN ', 'open'],
		['rolling', 'rolling'],
		['Rolling / Ongoing', 'rolling'],
		['ongoing', 'rolling'],
		['Coming Soon', 'coming_soon'],
		['coming_soon', 'coming_soon'],
		['Closed', 'closed'],
		['', 'open'],
		[null, 'open']
	])('maps %j to %s', (input, expected) => {
		expect(normalizeFundingApplicationStatus(input)).toBe(expected);
	});
});

describe('buildModerationFields for closed listings', () => {
	it('keeps the original publish date when an editor closes a listing', () => {
		const publishedAt = new Date('2026-03-01T00:00:00Z');
		const fields = buildModerationFields(
			{ publishedAt, reviewedById: 'admin-0' },
			{ status: 'closed', reviewerId: 'admin-1' }
		);
		expect(fields).toMatchObject({ status: 'closed', publishedAt, reviewedById: 'admin-1' });
	});
});

// The expiry rules are SQL, so they are checked against a real Postgres.
describe.runIf(Boolean(process.env.DATABASE_URL))('content expiry (database)', () => {
	type Expiry = typeof import('../src/lib/server/content-expiry');
	type Schema = typeof import('../src/lib/server/db/schema');
	let expiry: Expiry;
	let schema: Schema;
	let database: (typeof import('../src/lib/server/db'))['db'];
	let sql: (typeof import('drizzle-orm'))['sql'];
	let inArray: (typeof import('drizzle-orm'))['inArray'];

	// All fixtures live in 1989 and the sweep runs "in 1990", so real rows are never touched.
	const NOW = new Date('1990-01-15T12:00:00Z');
	const ts = (iso: string | null) => (iso ? new Date(iso) : null);
	const tag = `expiry-test-${Date.now()}`;
	const jobIds: string[] = [];
	const fundingIds: string[] = [];

	beforeAll(async () => {
		expiry = await import('../src/lib/server/content-expiry');
		schema = await import('../src/lib/server/db/schema');
		({ db: database } = await import('../src/lib/server/db'));
		({ sql, inArray } = await import('drizzle-orm'));
	});

	afterAll(async () => {
		if (jobIds.length) await database.delete(schema.jobs).where(inArray(schema.jobs.id, jobIds));
		if (fundingIds.length)
			await database.delete(schema.funding).where(inArray(schema.funding.id, fundingIds));
	});

	const cutoff = async (deadline: string) => {
		const [row] = await database.execute<{ epoch: number }>(
			sql`select extract(epoch from ${expiry.deadlineCutoffSql(sql`${deadline}::timestamptz`)})::float8 as epoch`
		);
		return new Date(Number(row!.epoch) * 1000).toISOString();
	};

	it('treats a midnight-UTC deadline as the whole day in Pacific time', async () => {
		// Jan 10 is PST (UTC-8): the day ends at 08:00 UTC on Jan 11.
		expect(await cutoff('1989-01-10T00:00:00Z')).toBe('1989-01-11T08:00:00.000Z');
		// Jul 10 is PDT (UTC-7).
		expect(await cutoff('1989-07-10T00:00:00Z')).toBe('1989-07-11T07:00:00.000Z');
	});

	it('treats a midnight-Pacific deadline as the whole day too', async () => {
		expect(await cutoff('1989-01-10T08:00:00Z')).toBe('1989-01-11T08:00:00.000Z');
	});

	it('treats a noon-UTC deadline from an older CSV import as the whole day', async () => {
		expect(await cutoff('1989-01-10T12:00:00Z')).toBe('1989-01-11T08:00:00.000Z');
		expect(await cutoff('1989-01-10T12:30:00Z')).toBe('1989-01-10T12:30:00.000Z');
	});

	it('closes a deadline with a time of day at that exact moment', async () => {
		expect(await cutoff('1989-01-10T23:59:00Z')).toBe('1989-01-10T23:59:00.000Z');
	});

	type Executor = Pick<typeof database, 'insert' | 'select' | 'update' | 'delete'>;
	class Rollback extends Error {}
	/** Run a test body in a transaction that is always rolled back. */
	const inRollback = async (body: (tx: Executor) => Promise<void>) => {
		await expect(
			database.transaction(async (tx) => {
				await body(tx);
				throw new Rollback();
			})
		).rejects.toBeInstanceOf(Rollback);
	};

	const insertJob = async (
		title: string,
		fields: Partial<Schema['jobs']['$inferInsert']>,
		executor: Executor = database
	): Promise<string> => {
		const [row] = await executor
			.insert(schema.jobs)
			.values({
				slug: `${tag}-job-${jobIds.length}`,
				title,
				status: 'published',
				createdAt: new Date('1989-01-01T00:00:00Z'),
				...fields
			})
			.returning({ id: schema.jobs.id });
		jobIds.push(row!.id);
		return row!.id;
	};

	const insertFunding = async (
		title: string,
		fields: Partial<Schema['funding']['$inferInsert']>,
		executor: Executor = database
	): Promise<string> => {
		const [row] = await executor
			.insert(schema.funding)
			.values({
				slug: `${tag}-funding-${fundingIds.length}`,
				title,
				status: 'published',
				createdAt: new Date('1989-01-01T00:00:00Z'),
				...fields
			})
			.returning({ id: schema.funding.id });
		fundingIds.push(row!.id);
		return row!.id;
	};

	it('lists only current public opportunities even before the sweep runs', async () => {
		const { getPublishedJobs, getJobBySlug } = await import('../src/lib/server/jobs');
		const { getPublishedFunding, getFundingBySlug } = await import('../src/lib/server/funding');
		const deadline = new Date('1989-09-01T00:00:00Z');
		const stale = await insertJob('Unconfirmed', {});
		const expired = await insertJob('Past deadline', {
			slug: `${tag}-old-job`,
			applicationDeadline: deadline
		});
		const hidden = await insertJob('Direct link', { unlisted: true, openUntilFilled: true });
		const ongoing = await insertJob('Until filled', { openUntilFilled: true });
		const recent = await insertJob('Reconfirmed', { lastConfirmedAt: new Date() });
		const closed = await insertFunding('Closed', {
			applicationStatus: 'closed',
			lastConfirmedAt: new Date()
		});
		const past = await insertFunding('Last round', { slug: `${tag}-old-grant`, deadline });
		const rolling = await insertFunding('Rolling', {
			slug: `${tag}-rolling`,
			deadline,
			applicationStatus: 'rolling'
		});
		const jobs = (await getPublishedJobs()).map((item) => item.id);
		const grants = (await getPublishedFunding()).map((item) => item.id);
		expect(
			jobs.filter((id) => [stale, expired, hidden, ongoing, recent].includes(id)).sort()
		).toEqual([ongoing, recent].sort());
		expect(grants.filter((id) => [closed, past, rolling].includes(id))).toEqual([rolling]);
		const { resolveFeaturedItems } = await import('../src/lib/server/homepage');
		const featured = await resolveFeaturedItems([
			{ coil: 'jobs', itemId: ongoing, title: 'Until filled' },
			{ coil: 'jobs', itemId: 'bad-id', title: 'Broken old link' },
			{ coil: 'jobs', itemId: hidden, title: 'Direct link' },
			{ coil: 'funding', itemId: rolling, title: 'Rolling' },
			{ coil: 'funding', itemId: past, title: 'Last round' },
			{ coil: 'jobs', itemId: recent, title: 'Reconfirmed' },
			{ coil: 'jobs', itemId: ongoing, title: 'Repeat' }
		]);
		expect(featured[0]).toMatchObject({ coil: 'jobs', title: 'Until filled' });
		expect(featured.map((item) => item.id)).toEqual([ongoing, rolling, recent]);
		expect(await getFundingBySlug(`${tag}-rolling`)).toMatchObject({
			applicationStatus: 'rolling',
			status: 'published',
			deadline: undefined
		});
		for (const item of [
			await getJobBySlug(`${tag}-old-job`),
			await getFundingBySlug(`${tag}-old-grant`)
		]) {
			expect(item?.status).toBe('closed');
			expect(item?.publishedAt).toBeTruthy();
		}
	});

	// The sweep is not scoped to fixtures, so it runs inside a rolled-back
	// transaction and never changes real rows in the database under test.
	it('closes expired listings, keeps live ones, and is idempotent', async () => {
		await inRollback(async (tx) => {
			const job = (title: string, fields: Partial<Schema['jobs']['$inferInsert']>) =>
				insertJob(title, fields, tx);
			const fund = (title: string, fields: Partial<Schema['funding']['$inferInsert']>) =>
				insertFunding(title, fields, tx);

			const pastDeadline = await job('Past deadline', {
				applicationDeadline: ts('1990-01-10T00:00:00Z')
			});
			const futureDeadline = await job('Future deadline', {
				applicationDeadline: ts('1990-02-01T00:00:00Z')
			});
			const deadlineToday = await job('Closes today', {
				applicationDeadline: ts('1990-01-15T00:00:00Z')
			});
			const staleNoDeadline = await job('Stale, no deadline', {
				publishedAt: ts('1989-10-01T00:00:00Z')
			});
			const reconfirmed = await job('Seen at source recently', {
				publishedAt: ts('1989-10-01T00:00:00Z'),
				lastConfirmedAt: ts('1990-01-01T00:00:00Z')
			});
			const untilFilled = await job('Open until filled', {
				publishedAt: ts('1989-01-01T00:00:00Z'),
				openUntilFilled: true
			});
			const draft = await job('Draft past deadline', {
				status: 'draft',
				applicationDeadline: ts('1989-06-01T00:00:00Z')
			});

			const fundPast = await fund('Past deadline grant', {
				deadline: ts('1989-12-01T00:00:00Z'),
				applicationStatus: 'open'
			});
			const fundRolling = await fund('Rolling grant', {
				applicationStatus: 'Rolling / Ongoing',
				publishedAt: ts('1989-01-01T00:00:00Z')
			});
			const fundRollingPastRound = await fund('Rolling grant with a past round deadline', {
				applicationStatus: 'rolling',
				deadline: ts('1989-12-01T00:00:00Z'),
				publishedAt: ts('1989-01-01T00:00:00Z')
			});
			const fundMarkedClosed = await fund('Marked closed', {
				applicationStatus: 'Closed',
				deadline: ts('1990-06-01T00:00:00Z')
			});
			const fundStale = await fund('Stale grant', {
				applicationStatus: 'open',
				publishedAt: ts('1989-10-01T00:00:00Z')
			});
			const fundFuture = await fund('Future grant', {
				applicationStatus: 'open',
				deadline: ts('1990-03-01T00:00:00Z')
			});

			// The first search removal for jobs fails; the next sweep retries it.
			removeDocuments.mockClear();
			removeDocuments.mockRejectedValueOnce(new Error('search is down'));
			const result = await expiry.sweepExpiredListings({ now: NOW, database: tx });
			const fixtureFunding = [
				fundPast,
				fundRolling,
				fundRollingPastRound,
				fundMarkedClosed,
				fundStale,
				fundFuture
			];
			expect(result.jobs).toEqual(expect.arrayContaining([pastDeadline, staleNoDeadline]));
			for (const id of [futureDeadline, deadlineToday, reconfirmed, untilFilled, draft]) {
				expect(result.jobs).not.toContain(id);
			}
			expect(new Set(result.funding.filter((id) => fixtureFunding.includes(id)))).toEqual(
				new Set([fundPast, fundMarkedClosed, fundStale])
			);
			expect(result.searchErrors).toBe(1);
			expect(removeDocuments).toHaveBeenCalledWith(
				'funding',
				expect.arrayContaining([fundPast, fundMarkedClosed, fundStale])
			);

			const jobs = await tx
				.select({
					id: schema.jobs.id,
					status: schema.jobs.status,
					closedAt: schema.jobs.closedAt,
					publishedAt: schema.jobs.publishedAt
				})
				.from(schema.jobs)
				.where(inArray(schema.jobs.id, jobIds));
			const byId = new Map(jobs.map((row) => [row.id, row]));
			// It had no publish date, so closing fills one in to keep its page public.
			expect(byId.get(pastDeadline)).toMatchObject({
				status: 'closed',
				closedAt: new Date('1990-01-11T08:00:00Z'),
				publishedAt: new Date('1989-01-01T00:00:00Z')
			});
			expect(byId.get(staleNoDeadline)).toMatchObject({
				status: 'closed',
				closedAt: new Date('1989-11-30T00:00:00Z')
			});
			for (const id of [futureDeadline, deadlineToday, reconfirmed, untilFilled]) {
				expect(byId.get(id)?.status).toBe('published');
			}
			expect(byId.get(draft)?.status).toBe('draft');

			const funding = await tx
				.select({ id: schema.funding.id, status: schema.funding.status })
				.from(schema.funding)
				.where(inArray(schema.funding.id, [fundRolling, fundRollingPastRound, fundFuture]));
			expect(funding.every((row) => row.status === 'published')).toBe(true);

			removeDocuments.mockClear();
			const again = await expiry.sweepExpiredListings({ now: NOW, database: tx });
			expect(again).toMatchObject({ jobs: [], funding: [], searchErrors: 0 });
			expect(removeDocuments).toHaveBeenCalledWith(
				'jobs',
				expect.arrayContaining([pastDeadline, staleNoDeadline])
			);
		});
	});

	it('re-adds a listing to search when it is republished during the removal', async () => {
		await inRollback(async (tx) => {
			const id = await insertJob(
				'Republished mid-sweep',
				{ applicationDeadline: ts('1990-01-10T00:00:00Z') },
				tx
			);
			removeDocuments.mockClear();
			indexDocument.mockClear();
			// An editor republishes (and indexes) the listing after the sweep read it as closed.
			removeDocuments.mockImplementationOnce(async () => {
				await tx
					.update(schema.jobs)
					.set({ status: 'published', applicationDeadline: null, openUntilFilled: true })
					.where(inArray(schema.jobs.id, [id]));
			});
			const result = await expiry.sweepExpiredListings({ now: NOW, database: tx });
			expect(result.jobs).toContain(id);
			expect(result.searchErrors).toBe(0);
			expect(indexDocument).toHaveBeenCalledWith('jobs', expect.objectContaining({ id }), {
				strict: true
			});
		});
	});

	it('keeps a listing republished as unlisted out of search', async () => {
		await inRollback(async (tx) => {
			const id = await insertJob(
				'Republished unlisted mid-sweep',
				{ applicationDeadline: ts('1990-01-10T00:00:00Z') },
				tx
			);
			removeDocuments.mockClear();
			indexDocument.mockClear();
			removeDocuments.mockImplementationOnce(async () => {
				await tx
					.update(schema.jobs)
					.set({ status: 'published', applicationDeadline: null, unlisted: true })
					.where(inArray(schema.jobs.id, [id]));
			});
			await expiry.sweepExpiredListings({ now: NOW, database: tx });
			expect(indexDocument).not.toHaveBeenCalledWith('jobs', expect.objectContaining({ id }), {
				strict: true
			});
		});
	});

	it('removes a re-added listing again if it was unlisted during the re-add', async () => {
		await inRollback(async (tx) => {
			const id = await insertJob(
				'Unlisted during re-add',
				{ applicationDeadline: ts('1990-01-10T00:00:00Z') },
				tx
			);
			removeDocuments.mockClear();
			removeDocuments.mockImplementationOnce(async () => {
				await tx
					.update(schema.jobs)
					.set({ status: 'published', applicationDeadline: null, openUntilFilled: true })
					.where(inArray(schema.jobs.id, [id]));
			});
			indexDocument.mockImplementationOnce(async () => {
				await tx
					.update(schema.jobs)
					.set({ unlisted: true })
					.where(inArray(schema.jobs.id, [id]));
			});
			await expiry.sweepExpiredListings({ now: NOW, database: tx });
			const removals = removeDocuments.mock.calls.filter(
				(call) => call[0] === 'jobs' && call[1].includes(id)
			);
			expect(removals).toHaveLength(2);
		});
	});

	it('removes a re-add next sweep when its final status could not be checked', async () => {
		await inRollback(async (tx) => {
			const id = await insertJob(
				'Re-add failed, then unpublished',
				{ applicationDeadline: ts('1990-01-10T00:00:00Z') },
				tx
			);
			removeDocuments.mockImplementationOnce(async () => {
				await tx
					.update(schema.jobs)
					.set({ status: 'published', applicationDeadline: null, openUntilFilled: true })
					.where(inArray(schema.jobs.id, [id]));
			});
			indexDocument.mockRejectedValueOnce(new Error('search is down'));
			await expiry.sweepExpiredListings({ now: NOW, database: tx });

			await tx
				.update(schema.jobs)
				.set({ status: 'draft' })
				.where(inArray(schema.jobs.id, [id]));
			removeDocuments.mockClear();
			await expiry.sweepExpiredListings({ now: NOW, database: tx });
			expect(removeDocuments).toHaveBeenCalledWith('jobs', expect.arrayContaining([id]));
		});
	});

	it('retries a failed re-add on the next sweep', async () => {
		await inRollback(async (tx) => {
			const id = await insertJob(
				'Republished while search was down',
				{ applicationDeadline: ts('1990-01-10T00:00:00Z') },
				tx
			);
			removeDocuments.mockClear();
			indexDocument.mockClear();
			removeDocuments.mockImplementationOnce(async () => {
				await tx
					.update(schema.jobs)
					.set({ status: 'published', applicationDeadline: null, openUntilFilled: true })
					.where(inArray(schema.jobs.id, [id]));
			});
			indexDocument.mockRejectedValueOnce(new Error('search is down'));
			const first = await expiry.sweepExpiredListings({ now: NOW, database: tx });
			expect(first.searchErrors).toBe(1);

			// The listing is published now, so the next sweep only finds it through the
			// retry, which runs even though that sweep's own removal fails.
			indexDocument.mockClear();
			removeDocuments.mockRejectedValueOnce(new Error('delete failed'));
			const second = await expiry.sweepExpiredListings({ now: NOW, database: tx });
			expect(second.searchErrors).toBe(1);
			expect(indexDocument).toHaveBeenCalledWith('jobs', expect.objectContaining({ id }), {
				strict: true
			});
		});
	});

	it('runs overlapping sweeps one after the other', async () => {
		await inRollback(async (tx) => {
			let release!: () => void;
			const gate = new Promise<void>((resolve) => (release = resolve));
			let started!: () => void;
			const removalStarted = new Promise<void>((resolve) => (started = resolve));
			removeDocuments.mockImplementationOnce(async () => {
				started();
				await gate;
			});
			const first = expiry.sweepExpiredListings({ now: NOW, database: tx });
			const second = expiry.sweepExpiredListings({ now: NOW, database: tx });
			try {
				await removalStarted;
				// Give an unqueued second sweep time to reach its own removal.
				await new Promise((resolve) => setTimeout(resolve, 100));
				// The second sweep waits while the first is still removing from search.
				expect(removeDocuments).toHaveBeenCalledTimes(1);
			} finally {
				release();
				await Promise.allSettled([first, second]);
			}
			await Promise.all([first, second]);
			expect(removeDocuments.mock.calls.length).toBeGreaterThan(2);
		});
	});

	it('keeps retrying a failed removal after the removal window', async () => {
		await inRollback(async (tx) => {
			const id = await insertJob(
				'Closed during a long outage',
				{ applicationDeadline: ts('1990-01-10T00:00:00Z') },
				tx
			);
			removeDocuments.mockRejectedValueOnce(new Error('search is down'));
			await expiry.sweepExpiredListings({ now: NOW, database: tx });
			removeDocuments.mockClear();
			const later = new Date(NOW.getTime() + 3 * 24 * 60 * 60 * 1000);
			await expiry.sweepExpiredListings({ now: later, database: tx });
			expect(removeDocuments).toHaveBeenCalledWith('jobs', expect.arrayContaining([id]));
		});
	});

	it('removes a re-added listing again if it was unpublished during the re-add', async () => {
		await inRollback(async (tx) => {
			const id = await insertJob(
				'Unpublished during re-add',
				{ applicationDeadline: ts('1990-01-10T00:00:00Z') },
				tx
			);
			const setStatus = (status: string) =>
				tx
					.update(schema.jobs)
					.set({ status })
					.where(inArray(schema.jobs.id, [id]));
			removeDocuments.mockImplementationOnce(async () => {
				await setStatus('published');
			});
			indexDocument.mockImplementationOnce(async () => {
				await setStatus('draft');
			});
			const result = await expiry.sweepExpiredListings({ now: NOW, database: tx });
			expect(result.searchErrors).toBe(0);
			// The second removal must come after the re-add, or search keeps the draft.
			const removals = removeDocuments.mock.calls
				.map((call, index) => ({ call, order: removeDocuments.mock.invocationCallOrder[index]! }))
				.filter(({ call }) => call[0] === 'jobs' && call[1].includes(id));
			expect(removals).toHaveLength(2);
			expect(removals[1]!.order).toBeGreaterThan(indexDocument.mock.invocationCallOrder[0]!);

			// The next sweep checks it once more and leaves the draft out of search.
			indexDocument.mockClear();
			await expiry.sweepExpiredListings({ now: NOW, database: tx });
			expect(indexDocument).not.toHaveBeenCalledWith('jobs', expect.objectContaining({ id }), {
				strict: true
			});
		});
	});

	it('retries removing an unpublished re-add when that removal fails', async () => {
		await inRollback(async (tx) => {
			const id = await insertJob(
				'Removal of re-add fails',
				{ applicationDeadline: ts('1990-01-10T00:00:00Z') },
				tx
			);
			const setStatus = (status: string) =>
				tx
					.update(schema.jobs)
					.set({ status })
					.where(inArray(schema.jobs.id, [id]));
			removeDocuments
				.mockImplementationOnce(async () => {
					await setStatus('published');
				})
				.mockImplementationOnce(async () => {
					throw new Error('search is down');
				});
			indexDocument.mockImplementationOnce(async () => {
				await setStatus('draft');
			});
			const first = await expiry.sweepExpiredListings({ now: NOW, database: tx });
			expect(first.searchErrors).toBe(1);

			// The draft is no longer closed, so only the retry list brings it back.
			removeDocuments.mockClear();
			await expiry.sweepExpiredListings({ now: NOW, database: tx });
			expect(removeDocuments).toHaveBeenCalledWith('jobs', expect.arrayContaining([id]));
		});
	});

	it('still rechecks earlier re-adds when a later re-add fails', async () => {
		await inRollback(async (tx) => {
			const unpublished = await insertJob(
				'Unpublished during re-add',
				{ applicationDeadline: ts('1990-01-10T00:00:00Z') },
				tx
			);
			const failing = await insertJob(
				'Re-add fails',
				{ applicationDeadline: ts('1990-01-10T00:00:00Z') },
				tx
			);
			const ids = [unpublished, failing];
			removeDocuments.mockImplementationOnce(async () => {
				await tx
					.update(schema.jobs)
					.set({ status: 'published' })
					.where(inArray(schema.jobs.id, ids));
			});
			indexDocument.mockImplementation(async (_scope, doc) => {
				if (doc.id === unpublished) {
					await tx
						.update(schema.jobs)
						.set({ status: 'draft' })
						.where(inArray(schema.jobs.id, [unpublished]));
				}
				if (doc.id === failing) throw new Error('add failed');
			});
			const result = await expiry.sweepExpiredListings({ now: NOW, database: tx });
			expect(result.searchErrors).toBe(1);
			expect(indexDocument).toHaveBeenCalledTimes(2);
			expect(removeDocuments).toHaveBeenCalledWith('jobs', [unpublished]);
		});
	});

	it('still removes closed jobs from search when closing funding fails', async () => {
		await inRollback(async (tx) => {
			const id = await insertJob(
				'Closed while funding fails',
				{ applicationDeadline: ts('1990-01-10T00:00:00Z') },
				tx
			);
			const failing = new Proxy(tx, {
				get(target, prop) {
					if (prop === 'update') {
						return (table: unknown) => {
							if (table === schema.funding) throw new Error('funding update failed');
							return target.update(table as typeof schema.jobs);
						};
					}
					const value = Reflect.get(target, prop);
					return typeof value === 'function' ? value.bind(target) : value;
				}
			});
			await expect(
				expiry.sweepExpiredListings({ now: NOW, database: failing as never })
			).rejects.toThrow('funding update failed');
			expect(removeDocuments).toHaveBeenCalledWith('jobs', expect.arrayContaining([id]));
		});
	});

	it('republishing a closed listing clears closedAt and restarts the clock', async () => {
		const { updateJob } = await import('../src/lib/server/jobs');
		const id = await insertJob('Republished', {
			status: 'closed',
			publishedAt: ts('1989-01-01T00:00:00Z'),
			closedAt: ts('1989-03-02T00:00:00Z')
		});

		const before = Date.now();
		const row = await updateJob(id, { status: 'published' });
		expect(row?.closedAt).toBeNull();
		expect(row?.lastConfirmedAt?.getTime()).toBeGreaterThanOrEqual(before - 5_000);

		const closed = await updateJob(id, { status: 'closed' });
		expect(closed?.closedAt).toBeInstanceOf(Date);
	});

	it('closing a published listing without a publish date keeps its page public', async () => {
		const { updateJob } = await import('../src/lib/server/jobs');
		const legacy = await insertJob('Legacy published', { publishedAt: null });
		const closed = await updateJob(legacy, { status: 'closed', publishedAt: null });
		expect(closed?.publishedAt).toEqual(closed?.createdAt);

		const submission = await insertJob('Never published', { status: 'pending', publishedAt: null });
		const rejected = await updateJob(submission, { status: 'closed', publishedAt: null });
		expect(rejected?.publishedAt).toBeNull();
	});

	it('markListingsConfirmed only touches published listings', async () => {
		const live = await insertJob('Live', { publishedAt: ts('1989-01-01T00:00:00Z') });
		const pending = await insertJob('Pending', { status: 'pending' });
		await expiry.markListingsConfirmed('jobs', [live, pending]);
		const rows = await database
			.select({ id: schema.jobs.id, lastConfirmedAt: schema.jobs.lastConfirmedAt })
			.from(schema.jobs)
			.where(inArray(schema.jobs.id, [live, pending]));
		const byId = new Map(rows.map((row) => [row.id, row.lastConfirmedAt]));
		expect(byId.get(live)).toBeInstanceOf(Date);
		expect(byId.get(pending)).toBeNull();
	});
});
