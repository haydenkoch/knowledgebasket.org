import { and, asc, eq, lt, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { withAdvisoryLock } from '$lib/server/db/advisory-lock';
import { importBatches, sourceRuns, sources } from '$lib/server/db/schema';
import { logServerEvent } from '$lib/server/observability';
import { SourceBusyError } from './busy';
export { SourceBusyError, SOURCE_BUSY_MESSAGE } from './busy';
import { ingestSource } from './pipeline';
import { randomRunId } from './shared';
import { dueSourceCondition } from './status-queries';
import type {
	IngestionExecutionOptions,
	IngestionResult,
	SchedulerRunResult,
	SchedulerSourceRunResult,
	SourceRecord
} from './types';

const DEFAULT_LIMIT = 10;

export async function selectDueSources(
	now = new Date(),
	limit = DEFAULT_LIMIT
): Promise<SourceRecord[]> {
	return db
		.select()
		.from(sources)
		.where(dueSourceCondition(now))
		.orderBy(asc(sources.nextCheckAt), asc(sources.lastCheckedAt))
		.limit(limit);
}

/** How long a scheduled pass may keep starting new sources. */
export const DEFAULT_RUN_BUDGET_MS = 10 * 60 * 1000;

/**
 * A run still marked `running` after this long was abandoned by a crashed or
 * redeployed process. The per-source sweep closes abandoned runs sooner, but
 * only for sources it is about to ingest.
 */
export const STALE_RUN_AGE_MS = 6 * 60 * 60 * 1000;

/**
 * A source's own `running` rows are closed when its lock is next taken, but
 * only once they are this old. During a deploy, an old instance that predates
 * the per-source lock may still be importing; the grace keeps us from closing
 * its live rows.
 */
export const LOCKED_STALE_RUN_AGE_MS = 30 * 60 * 1000;

export const RUN_DUE_LOCK_KEY = 'source-ops:run-due';
export function sourceLockKey(sourceId: string) {
	return `source-ops:source:${sourceId}`;
}

export async function runDueSources(options?: {
	now?: Date;
	limit?: number;
	trigger?: string;
	triggeredBy?: string | null;
	/** Stop starting new sources once this many ms have passed. */
	budgetMs?: number;
}): Promise<SchedulerRunResult> {
	const now = options?.now ?? new Date();
	const limit = options?.limit ?? DEFAULT_LIMIT;
	const trigger = options?.trigger ?? 'scheduler';
	const budgetMs = options?.budgetMs ?? DEFAULT_RUN_BUDGET_MS;
	const triggerRunId = randomRunId();
	const startedAt = new Date();

	const locked = await withAdvisoryLock(RUN_DUE_LOCK_KEY, async (passLock) => {
		const staleRunsClosed = await sweepStaleRuns(new Date(startedAt.getTime() - STALE_RUN_AGE_MS));
		const dueSources = await selectDueSources(now, limit);
		const results: SchedulerSourceRunResult[] = [];
		let deferredForBudget = 0;

		for (const [index, source] of dueSources.entries()) {
			if (Date.now() - startedAt.getTime() >= budgetMs) {
				deferredForBudget = dueSources.length - index;
				break;
			}
			// Without the pass lock a second pass may already be running, so
			// stop instead of racing it through the same selection.
			await passLock.assertHeld();
			// A pass can take minutes. Staff may have put the source on hold, or checked it, since.
			const [stillDue] = await db
				.select({ id: sources.id })
				.from(sources)
				.where(and(eq(sources.id, source.id), dueSourceCondition(now)));
			if (!stillDue) continue;
			results.push(
				await runSourceNow(source.id, trigger, {
					triggerRunId,
					triggeredBy: options?.triggeredBy ?? null
				})
			);
		}

		return { dueSources, results, deferredForBudget, staleRunsClosed };
	});

	if (!locked.acquired) {
		return {
			trigger,
			triggerRunId,
			startedAt: startedAt.toISOString(),
			completedAt: new Date().toISOString(),
			totalSelected: 0,
			totalProcessed: 0,
			totalSucceeded: 0,
			totalFailed: 0,
			totalCandidatesCreated: 0,
			totalAutoApproved: 0,
			lockRefused: true,
			results: []
		};
	}

	const { dueSources, results, deferredForBudget, staleRunsClosed } = locked.value;
	return {
		trigger,
		triggerRunId,
		startedAt: startedAt.toISOString(),
		completedAt: new Date().toISOString(),
		totalSelected: dueSources.length,
		totalProcessed: results.length,
		totalSucceeded: results.filter((result) => result.success).length,
		totalFailed: results.filter((result) => !result.success).length,
		totalCandidatesCreated: results.reduce((sum, result) => sum + result.candidatesCreated, 0),
		totalAutoApproved: results.reduce((sum, result) => sum + result.autoApprovedCount, 0),
		deferredForBudget,
		staleRunsClosed,
		results
	};
}

/**
 * Ingest one source while holding its lock, so a manual import and a
 * scheduled run never ingest the same source at once. Throws
 * `SourceBusyError` when another runner holds the lock.
 */
export async function ingestSourceExclusive(
	sourceId: string,
	options: IngestionExecutionOptions = {}
): Promise<IngestionResult> {
	const locked = await withAdvisoryLock(sourceLockKey(sourceId), async (lock) => {
		await closeStaleRuns(sourceId, new Date(Date.now() - LOCKED_STALE_RUN_AGE_MS));
		return ingestSource(sourceId, { ...options, assertLockHeld: lock.assertHeld });
	});
	if (!locked.acquired) throw new SourceBusyError();
	return locked.value;
}

export async function runSourceNow(
	sourceId: string,
	trigger: string,
	options?: { triggerRunId?: string | null; triggeredBy?: string | null }
): Promise<SchedulerSourceRunResult> {
	const [source] = await db.select().from(sources).where(eq(sources.id, sourceId)).limit(1);
	const failure = (sourceName: string, error: string): SchedulerSourceRunResult => ({
		sourceId,
		sourceName,
		success: false,
		batchId: null,
		fetchLogId: null,
		candidatesCreated: 0,
		autoApprovedCount: 0,
		error
	});
	if (!source) return failure('Unknown source', 'Source not found');

	try {
		const result = await ingestSourceExclusive(sourceId, {
			trigger,
			triggerRunId: options?.triggerRunId ?? null,
			triggeredBy: options?.triggeredBy ?? null,
			enableAutoApprove: true
		});
		return {
			sourceId,
			sourceName: source.name,
			success: result.success,
			batchId: result.batchId,
			fetchLogId: result.fetchLogId,
			candidatesCreated: result.candidatesCreated,
			autoApprovedCount: result.autoApprovedCount,
			error: result.errors[0] ?? null
		};
	} catch (error) {
		return failure(source.name, error instanceof Error ? error.message : 'Source run failed');
	}
}

/**
 * Close abandoned runs across all sources. Each source's rows are closed only
 * while holding that source's lock, so a long import that is still running
 * keeps its rows; busy sources are skipped until the next pass.
 */
export async function sweepStaleRuns(olderThan: Date): Promise<number> {
	const staleSources = await db
		.selectDistinct({ sourceId: sourceRuns.sourceId })
		.from(sourceRuns)
		.where(and(eq(sourceRuns.status, 'running'), lt(sourceRuns.startedAt, olderThan)))
		.unionAll(
			db
				.selectDistinct({ sourceId: importBatches.sourceId })
				.from(importBatches)
				.where(and(eq(importBatches.status, 'running'), lt(importBatches.startedAt, olderThan)))
		);

	let closed = 0;
	for (const sourceId of new Set(staleSources.map((row) => row.sourceId))) {
		const locked = await withAdvisoryLock(sourceLockKey(sourceId), () =>
			closeStaleRuns(sourceId, olderThan)
		);
		if (locked.acquired) closed += locked.value;
	}
	return closed;
}

/**
 * Mark a source's `running` source runs and import batches started before
 * `olderThan` as failed. The caller must hold the source's lock, so no runner
 * that takes the lock can own these rows.
 */
export async function closeStaleRuns(sourceId: string, olderThan: Date): Promise<number> {
	const completedAt = new Date();
	const closedRuns = await db
		.update(sourceRuns)
		.set({
			status: 'failed',
			completedAt,
			errors: sql`${sourceRuns.errors} || ${JSON.stringify([STALE_RUN_MESSAGE])}::jsonb`
		})
		.where(
			and(
				eq(sourceRuns.status, 'running'),
				eq(sourceRuns.sourceId, sourceId),
				lt(sourceRuns.startedAt, olderThan)
			)
		)
		.returning({ id: sourceRuns.id });

	await db
		.update(importBatches)
		.set({
			status: 'failed',
			completedAt,
			errors: sql`${importBatches.errors} || ${JSON.stringify([
				{ stage: 'scheduler', error: STALE_RUN_MESSAGE }
			])}::jsonb`
		})
		.where(
			and(
				eq(importBatches.status, 'running'),
				eq(importBatches.sourceId, sourceId),
				lt(importBatches.startedAt, olderThan)
			)
		);

	if (closedRuns.length > 0) {
		logServerEvent('ingestion.stale_runs_closed', { count: closedRuns.length, sourceId }, 'warn');
	}
	return closedRuns.length;
}

const STALE_RUN_MESSAGE = 'Run was abandoned before it finished and was closed by the scheduler.';
