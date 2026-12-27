import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { importBatches, sources } from '$lib/server/db/schema';

/** The one rule for "this source is due", shared by the scheduler and the counts. */
export function dueSourceCondition(now: Date) {
	return and(
		eq(sources.enabled, true),
		eq(sources.quarantined, false),
		eq(sources.status, 'active'),
		sql`${sources.adapterType} is not null`,
		sql`${sources.ingestionMethod} not in ('manual_only', 'manual_with_reminder')`,
		or(
			lte(sources.nextCheckAt, now),
			isNull(sources.lastCheckedAt),
			// A cleared next-check time must not park a scheduled source for good.
			// A manual source has none by design and waits for staff.
			and(isNull(sources.nextCheckAt), sql`${sources.fetchCadence} <> 'manual'`)
		)
	);
}

export async function countDueSources(now = new Date()): Promise<number> {
	const [row] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(sources)
		.where(dueSourceCondition(now));
	return row?.count ?? 0;
}

/** Triggers that belong to scheduled passes rather than one-off imports. */
const SCHEDULED_TRIGGERS = new Set(['scheduler', 'api', 'cron']);

export async function getLatestSchedulerRunSummary() {
	const batches = await db
		.select({
			id: importBatches.id,
			sourceId: importBatches.sourceId,
			status: importBatches.status,
			startedAt: importBatches.startedAt,
			completedAt: importBatches.completedAt,
			itemsNew: importBatches.itemsNew,
			itemsUpdated: importBatches.itemsUpdated,
			errors: importBatches.errors,
			sourceName: sources.name
		})
		.from(importBatches)
		.innerJoin(sources, eq(importBatches.sourceId, sources.id))
		.orderBy(sql`${importBatches.startedAt} desc`)
		.limit(50);

	const runs = new Map<string, typeof batches>();
	for (const batch of batches) {
		const meta = getBatchMeta(batch.errors);
		if (!meta?.trigger_run_id || !SCHEDULED_TRIGGERS.has(meta.trigger ?? '')) continue;
		const existing = runs.get(meta.trigger_run_id) ?? [];
		existing.push(batch);
		runs.set(meta.trigger_run_id, existing);
	}

	const [latestRunId, latestBatches] = runs.entries().next().value ?? [];
	if (!latestRunId || !latestBatches) return null;

	return {
		triggerRunId: latestRunId,
		startedAt:
			latestBatches
				.map((batch) => batch.startedAt)
				.sort((left, right) => left.getTime() - right.getTime())[0] ?? null,
		completedAt:
			latestBatches
				.map((batch) => batch.completedAt)
				.filter((value): value is Date => value instanceof Date)
				.sort((left, right) => right.getTime() - left.getTime())[0] ?? null,
		totalSources: latestBatches.length,
		totalNew: latestBatches.reduce((sum, batch) => sum + batch.itemsNew, 0),
		totalUpdated: latestBatches.reduce((sum, batch) => sum + batch.itemsUpdated, 0),
		results: latestBatches.map((batch) => ({
			sourceId: batch.sourceId,
			sourceName: batch.sourceName,
			status: batch.status,
			startedAt: batch.startedAt,
			completedAt: batch.completedAt
		}))
	};
}

function getBatchMeta(value: unknown) {
	if (!Array.isArray(value)) return null;
	return value.find(
		(entry): entry is { stage?: string; trigger?: string; trigger_run_id?: string } =>
			Boolean(entry) && typeof entry === 'object' && (entry as { stage?: string }).stage === 'meta'
	);
}
