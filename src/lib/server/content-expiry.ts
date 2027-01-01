/**
 * Automatic expiry for time-bound listings (jobs and funding).
 *
 * A published listing closes when:
 * - it has a deadline and the deadline has passed. A deadline stored at midnight
 *   (UTC or Pacific) or noon UTC is a date-only deadline and stays open through the end of
 *   that day in Pacific time;
 * - it has no deadline, is not marked ongoing, and nobody has posted, republished
 *   or re-confirmed it at its source for NO_DEADLINE_TTL_DAYS.
 *
 * Closing sets status to 'closed' and stamps closedAt with the moment it closed.
 * Closed listings drop out of browse pages, counts and search, but their detail
 * pages stay reachable (noindex) so old links explain what happened.
 *
 * The rules live in one SQL expression per table so the sweep, which runs as a
 * single guarded UPDATE, needs no lock and is safe to run from several places.
 */
import { and, eq, inArray, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { env } from '$env/dynamic/private';
import { db, type DbExecutor } from '$lib/server/db';
import { funding as fundingTable, jobs as jobsTable } from '$lib/server/db/schema';
import { SITE_TIME_ZONE } from '$lib/utils/deadline';

export { SITE_TIME_ZONE };
export const NO_DEADLINE_TTL_DAYS = 60;

/** Whether a job with no deadline was posted so long ago that it would be listed as closed. */
export function postedTooLongAgo(postedAt: Date, now = new Date()): boolean {
	return now.getTime() - postedAt.getTime() >= NO_DEADLINE_TTL_DAYS * 24 * 60 * 60 * 1000;
}

type Expr = SQLWrapper;

/** When a deadline stops accepting applications. Mirrors deadlineCutoff in $lib/utils/deadline. */
export function deadlineCutoffSql(deadline: Expr): SQL<Date> {
	// A date-only deadline is stored at midnight of its calendar date, in UTC on
	// the server or in Pacific time from a local machine, or at noon UTC by older
	// CSV imports. Read the calendar date in
	// the zone it was stored in, then close at the end of that date in Pacific time.
	const endOfPacificDay = (calendarDate: SQL) =>
		sql`((${calendarDate} + 1)::timestamp at time zone ${SITE_TIME_ZONE})`;
	return sql<Date>`case
		when ${deadline} - date_trunc('day', ${deadline}, 'UTC') in (interval '0 hours', interval '12 hours')
			then ${endOfPacificDay(sql`(${deadline} at time zone 'UTC')::date`)}
		when ${deadline} = date_trunc('day', ${deadline}, ${SITE_TIME_ZONE})
			then ${endOfPacificDay(sql`(${deadline} at time zone ${SITE_TIME_ZONE})::date`)}
		else ${deadline}
	end`;
}

function lastSeenPlusTtlSql(cols: { publishedAt: Expr; lastConfirmedAt: Expr; createdAt: Expr }) {
	// Elapsed hours, not calendar days, so the result does not depend on the session time zone.
	return sql`(greatest(${cols.publishedAt}, ${cols.lastConfirmedAt}, ${cols.createdAt}) + ${sql.raw(`interval '${NO_DEADLINE_TTL_DAYS * 24} hours'`)})`;
}

export type JobExpiryColumns = {
	deadline: Expr;
	openUntilFilled: Expr;
	publishedAt: Expr;
	lastConfirmedAt: Expr;
	createdAt: Expr;
};

/** When a job closes, or NULL if it stays open until an editor closes it. */
export function jobClosesAtSql(cols: JobExpiryColumns): SQL<Date | null> {
	return sql<Date | null>`(case
		when ${cols.deadline} is not null then ${deadlineCutoffSql(cols.deadline)}
		when coalesce(${cols.openUntilFilled}, false) then null
		else ${lastSeenPlusTtlSql(cols)}
	end)`;
}

export type FundingExpiryColumns = {
	deadline: Expr;
	applicationStatus: Expr;
	publishedAt: Expr;
	lastConfirmedAt: Expr;
	createdAt: Expr;
	now: Expr;
};

/**
 * When a funding listing closes, or NULL if it is rolling. A listing whose
 * application status says it is closed closes at `now`. Rolling status wins
 * over a deadline, which for a rolling program is one round's cutoff.
 */
export function fundingClosesAtSql(cols: FundingExpiryColumns): SQL<Date | null> {
	return sql<Date | null>`(case
		when lower(trim(coalesce(${cols.applicationStatus}, ''))) = 'closed' then ${cols.now}
		when coalesce(${cols.applicationStatus}, '') ~* '(rolling|ongoing)' then null
		when ${cols.deadline} is not null then ${deadlineCutoffSql(cols.deadline)}
		else ${lastSeenPlusTtlSql(cols)}
	end)`;
}

/** Funding application statuses that mean applications are always open. */
export function isRollingFundingStatus(status: string | null | undefined): boolean {
	return /rolling|ongoing/i.test(status ?? '');
}

export const jobColumns: JobExpiryColumns = {
	deadline: jobsTable.applicationDeadline,
	openUntilFilled: jobsTable.openUntilFilled,
	publishedAt: jobsTable.publishedAt,
	lastConfirmedAt: jobsTable.lastConfirmedAt,
	createdAt: jobsTable.createdAt
};

const fundingColumns = {
	deadline: fundingTable.deadline,
	applicationStatus: fundingTable.applicationStatus,
	publishedAt: fundingTable.publishedAt,
	lastConfirmedAt: fundingTable.lastConfirmedAt,
	createdAt: fundingTable.createdAt
};

// Browse and search must agree with the sweep even while the worker is asleep.
// NULL here means an explicitly ongoing opportunity.
export const jobStillOpen = sql<boolean>`coalesce(${jobClosesAtSql(jobColumns)} > now(), true)`;
export const fundingStillOpen = sql<boolean>`coalesce(${fundingClosesAtSql({ ...fundingColumns, now: sql`now()` })} > now(), true)`;

/**
 * The status the next sweep will store, so staff see an expired listing as closed right away,
 * as visitors do. Publishing it again restarts its time.
 */
export const jobStatusNow = sql<string>`(case when ${jobsTable.status} = 'published' and not ${jobStillOpen} then 'closed' else ${jobsTable.status} end)`;
export const fundingStatusNow = sql<string>`(case when ${fundingTable.status} = 'published' and not ${fundingStillOpen} then 'closed' else ${fundingTable.status} end)`;

/** A row as the next sweep will leave it. A closed page needs a publish date to stay public. */
export function asOfNow<T extends { status: string; publishedAt: Date | null; createdAt: Date }>(
	row: T,
	status: string
): T {
	if (row.status === status) return row;
	return { ...row, status, publishedAt: row.publishedAt ?? row.createdAt };
}

export type SweepResult = {
	jobs: string[];
	funding: string[];
};

/** Guarded updates let overlapping invocations safely close each listing once. */
export async function sweepExpiredListings(
	options: { now?: Date; database?: DbExecutor } = {}
): Promise<SweepResult> {
	const database = options.database ?? db;
	const now = sql`${(options.now ?? new Date()).toISOString()}::timestamptz`;
	const result: SweepResult = { jobs: [], funding: [] };
	let failure: unknown = null;
	const closeScope = async (scope: keyof SweepResult, close: () => Promise<{ id: string }[]>) => {
		try {
			result[scope] = (await close()).map((row) => row.id);
		} catch (error) {
			failure ??= error;
		}
	};

	const jobClosesAt = jobClosesAtSql(jobColumns);
	await closeScope('jobs', () =>
		database
			.update(jobsTable)
			.set({
				status: 'closed',
				closedAt: jobClosesAt,
				publishedAt: sql`coalesce(${jobsTable.publishedAt}, ${jobsTable.createdAt})`,
				updatedAt: now
			})
			.where(and(eq(jobsTable.status, 'published'), sql`${jobClosesAt} <= ${now}`))
			.returning({ id: jobsTable.id })
	);

	const fundingClosesAt = fundingClosesAtSql({ ...fundingColumns, now });
	await closeScope('funding', () =>
		database
			.update(fundingTable)
			.set({
				status: 'closed',
				closedAt: fundingClosesAt,
				publishedAt: sql`coalesce(${fundingTable.publishedAt}, ${fundingTable.createdAt})`,
				updatedAt: now
			})
			.where(and(eq(fundingTable.status, 'published'), sql`${fundingClosesAt} <= ${now}`))
			.returning({ id: fundingTable.id })
	);

	if (failure) throw failure;
	return result;
}

/**
 * Record that ingestion saw these published listings still live at their source,
 * which restarts the no-deadline expiry clock.
 */
export async function markListingsConfirmed(
	coil: 'jobs' | 'funding',
	ids: string[],
	database: DbExecutor = db
): Promise<void> {
	if (ids.length === 0) return;
	const table = coil === 'jobs' ? jobsTable : fundingTable;
	await database
		.update(table)
		// Being seen again is not an edit: keep the last-updated time staff sort by.
		.set({ lastConfirmedAt: sql`now()`, updatedAt: sql`${table.updatedAt}` })
		.where(and(inArray(table.id, ids), eq(table.status, 'published')));
}

/**
 * Automatic closing is opt-in. Existing listings have no lastConfirmedAt and
 * openUntilFilled defaults to false, so the first sweep closes every published
 * listing with a passed deadline or no activity for NO_DEADLINE_TTL_DAYS.
 * Review those rows before setting CONTENT_EXPIRY_SWEEP=on.
 */
export function contentExpiryEnabled(): boolean {
	return env.CONTENT_EXPIRY_SWEEP?.trim().toLowerCase() === 'on';
}

/**
 * Extra columns to write when a job or funding listing changes status:
 * publishing (or republishing) restarts the no-deadline clock and clears the
 * close stamp; closing stamps when it closed, which for an expired listing was
 * earlier. A closed listing's page stays public only with a publish date, so
 * closing a published row that lacks one fills it from createdAt, as the sweep
 * does. Never-published rows stay private.
 */
export function statusLifecycleFields(
	table: typeof jobsTable | typeof fundingTable,
	status: string | null | undefined,
	publishedAt?: Date | null
): { closedAt?: SQL | null; lastConfirmedAt?: SQL; publishedAt?: Date | SQL } {
	const [statusNow, closesAt] =
		table === jobsTable
			? [jobStatusNow, jobClosesAtSql(jobColumns)]
			: [fundingStatusNow, fundingClosesAtSql({ ...fundingColumns, now: sql`now()` })];
	if (status === 'published') {
		return {
			closedAt: null,
			lastConfirmedAt: sql`case when ${statusNow} <> 'published' then now() else ${table.lastConfirmedAt} end`
		};
	}
	if (status === 'closed') {
		return {
			closedAt: sql`coalesce(${table.closedAt}, case when ${table.status} = 'published' then least(${closesAt}, now()) else now() end)`,
			publishedAt:
				publishedAt ??
				sql`coalesce(${table.publishedAt}, case when ${table.status} = 'published' then ${table.createdAt} end)`
		};
	}
	return {};
}
