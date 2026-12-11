import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { normalizeFundingApplicationStatus } from '$lib/utils/funding-status';
import { buildModerationFields, resolveEditedStatus } from '$lib/server/admin-content';
import { deadlineCutoff, isDeadlinePast } from '$lib/utils/deadline';

const removeDocument = vi.fn(async () => {});
const removeDocuments = vi.fn(async (_scope: string, _ids: string[]) => {});
const indexDocument = vi.fn(async () => {});
vi.mock('../src/lib/server/meilisearch', () => ({
	removeDocument,
	removeDocuments,
	indexDocument
}));

describe('deadlineCutoff', () => {
	it.each([
		// Date-only deadlines stay open through the end of the Pacific day.
		['1989-01-10T00:00:00Z', '1989-01-11T08:00:00.000Z'],
		['1989-07-10T00:00:00Z', '1989-07-11T07:00:00.000Z'],
		['1989-01-10T08:00:00Z', '1989-01-11T08:00:00.000Z'],
		['1989-01-31T00:00:00Z', '1989-02-01T08:00:00.000Z'],
		// Spring-forward day: the next midnight is PDT.
		['2026-03-08T00:00:00Z', '2026-03-09T07:00:00.000Z'],
		// A deadline with a time of day closes at that moment.
		['1989-01-10T23:59:00Z', '1989-01-10T23:59:00.000Z']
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
					closedAt: schema.jobs.closedAt
				})
				.from(schema.jobs)
				.where(inArray(schema.jobs.id, jobIds));
			const byId = new Map(jobs.map((row) => [row.id, row]));
			expect(byId.get(pastDeadline)).toMatchObject({
				status: 'closed',
				closedAt: new Date('1990-01-11T08:00:00Z')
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
			expect(indexDocument).toHaveBeenCalledWith('jobs', expect.objectContaining({ id }));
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

// pipeline.ts imports the database module, which needs DATABASE_URL to load.
describe.runIf(Boolean(process.env.DATABASE_URL))('findConfirmedListings', () => {
	const jobCandidate = (overrides: Record<string, unknown> = {}) =>
		({
			normalizedData: { coil: 'jobs', url: 'https://example.org/jobs/42' },
			sourceItemId: null,
			dedupe: { result: 'new', match: null, strategyUsed: null },
			...overrides
		}) as never;
	const lookup = (byUrl: string | null, byExternalId: string | null = null) => ({
		byUrl: vi.fn(async () =>
			byUrl ? ({ strategy: 'url_match', publishedRecordId: byUrl } as never) : null
		),
		byExternalId: vi.fn(async () =>
			byExternalId ? ({ strategy: 'external_id', publishedRecordId: byExternalId } as never) : null
		)
	});

	it('confirms the listing an exact match points at', async () => {
		const { findConfirmedListings } = await import('../src/lib/server/ingestion/pipeline');
		const result = await findConfirmedListings(
			'source-1',
			[
				jobCandidate({
					dedupe: {
						result: 'duplicate',
						match: { strategy: 'url_match', publishedRecordId: 'job-1' },
						strategyUsed: 'url_match'
					}
				})
			],
			lookup(null)
		);
		expect(result).toEqual({ jobs: ['job-1'], funding: [] });
	});

	it('checks the URL directly when dedupe settled on a composite match', async () => {
		const { findConfirmedListings } = await import('../src/lib/server/ingestion/pipeline');
		const result = await findConfirmedListings(
			'source-1',
			[
				jobCandidate({
					dedupe: {
						result: 'update',
						match: { strategy: 'composite_key', publishedRecordId: 'other-job' },
						strategyUsed: 'composite_key'
					}
				})
			],
			lookup('job-2')
		);
		expect(result.jobs).toEqual(['job-2']);
	});

	it('does not confirm a listing from a composite or fuzzy match alone', async () => {
		const { findConfirmedListings } = await import('../src/lib/server/ingestion/pipeline');
		const result = await findConfirmedListings(
			'source-1',
			[
				jobCandidate({
					dedupe: {
						result: 'update',
						match: { strategy: 'title_fuzzy', publishedRecordId: 'other-job' },
						strategyUsed: 'title_fuzzy'
					}
				})
			],
			lookup(null)
		);
		expect(result.jobs).toEqual([]);
	});
});
