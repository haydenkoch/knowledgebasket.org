import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { normalizeFundingApplicationStatus } from '$lib/utils/funding-status';
import { buildModerationFields } from '$lib/server/admin-content';

const removeDocument = vi.fn(async () => {});
const indexDocument = vi.fn(async () => {});
vi.mock('../src/lib/server/meilisearch', () => ({ removeDocument, indexDocument }));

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

	const insertJob = async (
		title: string,
		fields: Partial<Schema['jobs']['$inferInsert']>
	): Promise<string> => {
		const [row] = await database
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
		fields: Partial<Schema['funding']['$inferInsert']>
	): Promise<string> => {
		const [row] = await database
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

	it('closes expired listings, keeps live ones, and is idempotent', async () => {
		const pastDeadline = await insertJob('Past deadline', {
			applicationDeadline: ts('1990-01-10T00:00:00Z')
		});
		const futureDeadline = await insertJob('Future deadline', {
			applicationDeadline: ts('1990-02-01T00:00:00Z')
		});
		const deadlineToday = await insertJob('Closes today', {
			applicationDeadline: ts('1990-01-15T00:00:00Z')
		});
		const staleNoDeadline = await insertJob('Stale, no deadline', {
			publishedAt: ts('1989-10-01T00:00:00Z')
		});
		const reconfirmed = await insertJob('Seen at source recently', {
			publishedAt: ts('1989-10-01T00:00:00Z'),
			lastConfirmedAt: ts('1990-01-01T00:00:00Z')
		});
		const untilFilled = await insertJob('Open until filled', {
			publishedAt: ts('1989-01-01T00:00:00Z'),
			openUntilFilled: true
		});
		const draft = await insertJob('Draft past deadline', {
			status: 'draft',
			applicationDeadline: ts('1989-06-01T00:00:00Z')
		});

		const fundPast = await insertFunding('Past deadline grant', {
			deadline: ts('1989-12-01T00:00:00Z'),
			applicationStatus: 'open'
		});
		const fundRolling = await insertFunding('Rolling grant', {
			applicationStatus: 'Rolling / Ongoing',
			publishedAt: ts('1989-01-01T00:00:00Z')
		});
		const fundMarkedClosed = await insertFunding('Marked closed', {
			applicationStatus: 'Closed',
			deadline: ts('1990-06-01T00:00:00Z')
		});
		const fundStale = await insertFunding('Stale grant', {
			applicationStatus: 'open',
			publishedAt: ts('1989-10-01T00:00:00Z')
		});
		const fundFuture = await insertFunding('Future grant', {
			applicationStatus: 'open',
			deadline: ts('1990-03-01T00:00:00Z')
		});

		const result = await expiry.sweepExpiredListings({ now: NOW });
		expect(new Set(result.jobs)).toEqual(new Set([pastDeadline, staleNoDeadline]));
		expect(new Set(result.funding)).toEqual(new Set([fundPast, fundMarkedClosed, fundStale]));
		expect(removeDocument).toHaveBeenCalledWith('jobs', pastDeadline);
		expect(removeDocument).toHaveBeenCalledWith('funding', fundStale);

		const jobs = await database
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

		const funding = await database
			.select({ id: schema.funding.id, status: schema.funding.status })
			.from(schema.funding)
			.where(inArray(schema.funding.id, [fundRolling, fundFuture]));
		expect(funding.every((row) => row.status === 'published')).toBe(true);

		const again = await expiry.sweepExpiredListings({ now: NOW });
		expect(again).toMatchObject({ jobs: [], funding: [] });
	});

	it('republishing a closed listing clears closedAt and restarts the clock', async () => {
		const { updateJob } = await import('../src/lib/server/jobs');
		const id = await insertJob('Republished', { publishedAt: ts('1989-01-01T00:00:00Z') });
		await expiry.sweepExpiredListings({ now: NOW });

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
