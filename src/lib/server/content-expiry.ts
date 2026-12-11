/**
 * Automatic expiry for time-bound listings (jobs and funding).
 *
 * A published listing closes when:
 * - it has a deadline and the deadline has passed. A deadline stored at midnight
 *   (UTC or Pacific) is a date-only deadline and stays open through the end of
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
import { and, eq, gte, inArray, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { env } from '$env/dynamic/private';
import { db, type DbExecutor } from '$lib/server/db';
import { funding as fundingTable, jobs as jobsTable } from '$lib/server/db/schema';
import { removeDocuments } from '$lib/server/meilisearch';
import { SITE_TIME_ZONE } from '$lib/utils/deadline';

export { SITE_TIME_ZONE };
export const NO_DEADLINE_TTL_DAYS = 60;
/** How long the sweep keeps re-sending search removals for closed listings. */
const SEARCH_REMOVAL_RETRY_MS = 24 * 60 * 60 * 1000;

type Expr = SQLWrapper;

/**
 * Listings removed from search by a sweep whose follow-up re-index failed. Held in
 * memory and retried by the next sweep; reindexPublished* skips any no longer published.
 */
const pendingReindex = { jobs: new Set<string>(), funding: new Set<string>() };

/** When a deadline stops accepting applications. Mirrors deadlineCutoff in $lib/utils/deadline. */
export function deadlineCutoffSql(deadline: Expr): SQL<Date> {
	// A date-only deadline is stored at midnight of its calendar date, in UTC on
	// the server or in Pacific time from a local machine. Read the calendar date in
	// the zone it was stored in, then close at the end of that date in Pacific time.
	const endOfPacificDay = (calendarDate: SQL) =>
		sql`((${calendarDate} + 1)::timestamp at time zone ${SITE_TIME_ZONE})`;
	return sql<Date>`case
		when ${deadline} = date_trunc('day', ${deadline}, 'UTC')
			then ${endOfPacificDay(sql`(${deadline} at time zone 'UTC')::date`)}
		when ${deadline} = date_trunc('day', ${deadline}, ${SITE_TIME_ZONE})
			then ${endOfPacificDay(sql`(${deadline} at time zone ${SITE_TIME_ZONE})::date`)}
		else ${deadline}
	end`;
}

function lastSeenPlusTtlSql(cols: { publishedAt: Expr; lastConfirmedAt: Expr; createdAt: Expr }) {
	return sql`(greatest(${cols.publishedAt}, ${cols.lastConfirmedAt}, ${cols.createdAt}) + ${sql.raw(`interval '${NO_DEADLINE_TTL_DAYS} days'`)})`;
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

export type SweepResult = {
	jobs: string[];
	funding: string[];
	searchErrors: number;
};

/**
 * Close every published job and funding listing whose time is up. Each table is
 * closed by one UPDATE guarded on status = 'published', so concurrent sweeps and
 * editor saves cannot double-close or reopen a row.
 */
export async function sweepExpiredListings(
	options: { now?: Date; database?: DbExecutor } = {}
): Promise<SweepResult> {
	const database = options.database ?? db;
	const now = sql`${(options.now ?? new Date()).toISOString()}::timestamptz`;

	const jobClosesAt = jobClosesAtSql(jobColumns);
	const closedJobs = await database
		.update(jobsTable)
		.set({ status: 'closed', closedAt: jobClosesAt, updatedAt: now })
		.where(and(eq(jobsTable.status, 'published'), sql`${jobClosesAt} <= ${now}`))
		.returning({ id: jobsTable.id });

	const fundingClosesAt = fundingClosesAtSql({
		deadline: fundingTable.deadline,
		applicationStatus: fundingTable.applicationStatus,
		publishedAt: fundingTable.publishedAt,
		lastConfirmedAt: fundingTable.lastConfirmedAt,
		createdAt: fundingTable.createdAt,
		now
	});
	const closedFunding = await database
		.update(fundingTable)
		.set({ status: 'closed', closedAt: fundingClosesAt, updatedAt: now })
		.where(and(eq(fundingTable.status, 'published'), sql`${fundingClosesAt} <= ${now}`))
		.returning({ id: fundingTable.id });

	// Remove closed listings from search. Read the ids back from the database
	// rather than trusting the UPDATE's result, so a listing an editor reopened in
	// the meantime is left alone, and keep re-sending removals for a day so a
	// failed one is retried on the next sweep.
	const since = new Date((options.now ?? new Date()).getTime() - SEARCH_REMOVAL_RETRY_MS);
	let searchErrors = 0;
	const unindex = async (
		scope: 'jobs' | 'funding',
		table: typeof jobsTable | typeof fundingTable
	) => {
		const rows = await database
			.select({ id: table.id })
			.from(table)
			.where(and(eq(table.status, 'closed'), gte(table.updatedAt, since)));
		const ids = rows.map((row) => row.id);
		try {
			await removeDocuments(scope, ids);
		} catch (error) {
			searchErrors += 1;
			console.error(`[content-expiry] could not remove closed ${scope} from search`, error);
			return;
		}
		// An editor may have republished and indexed one of these after the read
		// above, and the removal just deleted it again. Re-add any that are now
		// published. A republish committed after this read indexes after the removal.
		// Ids whose re-add fails are kept and retried on the next sweep.
		const pending = pendingReindex[scope];
		const toReindex = [...new Set([...pending, ...ids])];
		try {
			if (scope === 'jobs')
				await (await import('$lib/server/jobs')).reindexPublishedJobs(toReindex, database);
			else await (await import('$lib/server/funding')).reindexPublishedFunding(toReindex, database);
			pending.clear();
		} catch (error) {
			searchErrors += 1;
			for (const id of toReindex) pending.add(id);
			console.error(`[content-expiry] could not re-add republished ${scope} to search`, error);
		}
	};
	await unindex('jobs', jobsTable);
	await unindex('funding', fundingTable);

	return {
		jobs: closedJobs.map((row) => row.id),
		funding: closedFunding.map((row) => row.id),
		searchErrors
	};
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
		.set({ lastConfirmedAt: sql`now()` })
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

const SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const FIRST_SWEEP_DELAY_MS = 30 * 1000;
let sweepTimer: ReturnType<typeof setInterval> | null = null;

async function runScheduledSweep() {
	try {
		const result = await sweepExpiredListings();
		const closed = result.jobs.length + result.funding.length;
		if (closed > 0 || result.searchErrors > 0) {
			console.info(
				`[content-expiry] closed ${result.jobs.length} jobs and ${result.funding.length} funding listings` +
					(result.searchErrors ? ` (${result.searchErrors} search removals failed)` : '')
			);
		}
	} catch (error) {
		console.error('[content-expiry] sweep failed', error);
	}
}

/** Start the in-process sweep: once shortly after boot, then every 15 minutes. */
export function startContentExpirySweep(): void {
	if (sweepTimer) return;
	const first = setTimeout(runScheduledSweep, FIRST_SWEEP_DELAY_MS);
	first.unref?.();
	sweepTimer = setInterval(runScheduledSweep, SWEEP_INTERVAL_MS);
	sweepTimer.unref?.();
}

/**
 * Extra columns to write when a job or funding listing changes status:
 * publishing (or republishing) restarts the no-deadline clock and clears the
 * close stamp; closing by hand stamps when it closed.
 */
export function statusLifecycleFields(
	table: typeof jobsTable | typeof fundingTable,
	status: string | null | undefined
): { closedAt?: SQL | null; lastConfirmedAt?: SQL } {
	if (status === 'published') {
		return {
			closedAt: null,
			lastConfirmedAt: sql`case when ${table.status} <> 'published' then now() else ${table.lastConfirmedAt} end`
		};
	}
	if (status === 'closed') {
		return { closedAt: sql`coalesce(${table.closedAt}, now())` };
	}
	return {};
}
