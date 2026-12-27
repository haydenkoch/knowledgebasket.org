import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { sourceFetchLog, sources } from '$lib/server/db/schema';

export type SourceFetchLogRow = typeof sourceFetchLog.$inferSelect;

export async function getFetchLogsForSource(
	sourceId: string,
	limit = 20
): Promise<SourceFetchLogRow[]> {
	return db
		.select()
		.from(sourceFetchLog)
		.where(eq(sourceFetchLog.sourceId, sourceId))
		.orderBy(desc(sourceFetchLog.attemptedAt))
		.limit(limit);
}

export async function getRecentFailures(limit = 20): Promise<
	Array<{
		log: SourceFetchLogRow;
		sourceName: string;
		sourceSlug: string;
	}>
> {
	const rows = await db
		.select({
			log: sourceFetchLog,
			sourceName: sources.name,
			sourceSlug: sources.slug
		})
		.from(sourceFetchLog)
		.innerJoin(sources, eq(sourceFetchLog.sourceId, sources.id))
		.where(
			and(
				eq(sources.enabled, true),
				sql`${sourceFetchLog.status} in ('failure', 'timeout', 'partial')`
			)
		)
		.orderBy(desc(sourceFetchLog.attemptedAt))
		.limit(limit);

	return rows.map((row) => ({
		log: row.log,
		sourceName: row.sourceName,
		sourceSlug: row.sourceSlug
	}));
}
