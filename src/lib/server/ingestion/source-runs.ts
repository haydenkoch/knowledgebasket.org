import { desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { sourceRunStages, sourceRuns, sources } from '$lib/server/db/schema';
import type { StageDiagnostic } from './types';

export async function createSourceRun(input: {
	sourceId: string;
	trigger: string;
	triggerRunId?: string | null;
	retryOfRunId?: string | null;
	triggeredBy?: string | null;
	adapterType?: string | null;
	adapterVersion?: string | null;
	fetchUrl?: string | null;
}) {
	const [row] = await db
		.insert(sourceRuns)
		.values({
			sourceId: input.sourceId,
			trigger: input.trigger,
			triggerRunId: input.triggerRunId ?? null,
			retryOfRunId: input.retryOfRunId ?? null,
			triggeredBy: input.triggeredBy ?? null,
			adapterType: input.adapterType ?? null,
			adapterVersion: input.adapterVersion ?? null,
			fetchUrl: input.fetchUrl ?? null
		})
		.returning();

	if (!row) throw new Error('Failed to create source run');
	return row;
}

export async function updateSourceRun(
	id: string,
	patch: Partial<
		Omit<typeof sourceRuns.$inferInsert, 'id' | 'sourceId' | 'createdAt' | 'updatedAt'>
	>
) {
	const [row] = await db.update(sourceRuns).set(patch).where(eq(sourceRuns.id, id)).returning();
	return row ?? null;
}

/** Saves every stage of a new run at once. */
export async function recordSourceRunStages(sourceRunId: string, stages: StageDiagnostic[]) {
	if (stages.length === 0) return;
	await db.insert(sourceRunStages).values(
		stages.map((stage) => ({
			sourceRunId,
			stage: stage.stage,
			status: stage.status,
			startedAt: new Date(stage.startedAt),
			completedAt: stage.completedAt ? new Date(stage.completedAt) : null,
			durationMs: stage.durationMs,
			itemCount: stage.itemCount ?? null,
			warnings: stage.warnings,
			errors: stage.errors,
			metrics: stage.metrics,
			details: stage.details
		}))
	);
}

export async function getRecentSourceRuns(sourceId: string, limit = 10) {
	return db
		.select()
		.from(sourceRuns)
		.where(eq(sourceRuns.sourceId, sourceId))
		.orderBy(desc(sourceRuns.startedAt))
		.limit(limit);
}

/** The stages of each run, in the order they started. */
export async function getStagesByRun(sourceRunIds: string[]) {
	const stages = sourceRunIds.length
		? await db
				.select()
				.from(sourceRunStages)
				.where(inArray(sourceRunStages.sourceRunId, sourceRunIds))
				.orderBy(sourceRunStages.startedAt)
		: [];
	return Map.groupBy(stages, (stage) => stage.sourceRunId);
}

export async function getSourceRunHealthMetrics(limit = 50) {
	const rows = await db
		.select({
			sourceId: sourceRuns.sourceId,
			sourceName: sources.name,
			totalRuns: sql<number>`count(*)::int`,
			failedRuns: sql<number>`count(*) filter (where ${sourceRuns.status} = 'failed')::int`,
			avgDurationMs: sql<number>`coalesce(avg(${sourceRuns.durationMs}), 0)::int`,
			missingImageRate: sql<number>`coalesce(avg(((${sourceRuns.metrics} ->> 'missingImageRate')::numeric)), 0)::float`,
			lowConfidenceRate: sql<number>`coalesce(avg(((${sourceRuns.metrics} ->> 'lowConfidenceRate')::numeric)), 0)::float`,
			enrichmentFailureRate: sql<number>`coalesce(avg(((${sourceRuns.metrics} ->> 'detailEnrichmentFailureRate')::numeric)), 0)::float`,
			aiConflictRate: sql<number>`coalesce(avg(((${sourceRuns.metrics} ->> 'aiConflictRate')::numeric)), 0)::float`
		})
		.from(sourceRuns)
		.innerJoin(sources, eq(sourceRuns.sourceId, sources.id))
		.groupBy(sourceRuns.sourceId, sources.name)
		.orderBy(desc(sql`count(*)`))
		.limit(limit);

	return rows;
}
