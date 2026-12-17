import * as Sentry from '@sentry/sveltekit';
import { and, asc, eq, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { withAdvisoryLock } from '$lib/server/db/advisory-lock';
import { importBatches, sourceRuns, sources } from '$lib/server/db/schema';
import { logServerEvent } from '$lib/server/observability';
import { ingestSource } from './pipeline';
import { randomRunId } from './shared';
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
		.where(
			and(
				eq(sources.enabled, true),
				eq(sources.quarantined, false),
				eq(sources.status, 'active'),
				sql`${sources.adapterType} is not null`,
				sql`${sources.ingestionMethod} not in ('manual_only', 'manual_with_reminder')`,
				or(lte(sources.nextCheckAt, now), isNull(sources.lastCheckedAt))
			)
		)
		.orderBy(asc(sources.nextCheckAt), asc(sources.lastCheckedAt))
		.limit(limit);
}

export async function countDueSources(now = new Date()): Promise<number> {
	const [row] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(sources)
		.where(
			and(
				eq(sources.enabled, true),
				eq(sources.quarantined, false),
				eq(sources.status, 'active'),
				sql`${sources.adapterType} is not null`,
				sql`${sources.ingestionMethod} not in ('manual_only', 'manual_with_reminder')`,
				or(lte(sources.nextCheckAt, now), isNull(sources.lastCheckedAt))
			)
		);
	return row?.count ?? 0;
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
export const SOURCE_BUSY_MESSAGE = 'Source is already being ingested by another runner.';

export function sourceLockKey(sourceId: string) {
	return `source-ops:source:${sourceId}`;
}

export class SourceBusyError extends Error {
	constructor() {
		super(SOURCE_BUSY_MESSAGE);
		this.name = 'SourceBusyError';
	}
}

export async function runDueSources(options?: {
	now?: Date;
	limit?: number;
	trigger?: string;
	triggeredBy?: string | null;
	/** Stop starting new sources once this many ms have passed. */
	budgetMs?: number;
}): Promise<SchedulerRunResult> {
	return Sentry.startSpan(
		{
			name: 'ingestion.run_due_sources',
			op: 'ingestion.scheduler',
			attributes: {
				'ingestion.trigger': options?.trigger ?? 'scheduler',
				'ingestion.limit': options?.limit ?? DEFAULT_LIMIT
			}
		},
		async () => {
			const now = options?.now ?? new Date();
			const limit = options?.limit ?? DEFAULT_LIMIT;
			const trigger = options?.trigger ?? 'scheduler';
			const budgetMs = options?.budgetMs ?? DEFAULT_RUN_BUDGET_MS;
			const triggerRunId = randomRunId();
			const startedAt = new Date();

			const locked = await withAdvisoryLock(RUN_DUE_LOCK_KEY, async (passLock) => {
				const staleRunsClosed = await sweepStaleRuns(
					new Date(startedAt.getTime() - STALE_RUN_AGE_MS)
				);
				const dueSources = await selectDueSources(now, limit);
				const results: SchedulerSourceRunResult[] = [];
				let deferredForBudget = 0;

				for (const source of dueSources) {
					if (Date.now() - startedAt.getTime() >= budgetMs) {
						deferredForBudget = dueSources.length - results.length;
						break;
					}
					// Without the pass lock a second pass may already be running, so
					// stop instead of racing it through the same selection.
					await passLock.assertHeld();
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
	);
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
	return Sentry.startSpan(
		{
			name: 'ingestion.run_source_now',
			op: 'ingestion.scheduler',
			attributes: {
				'ingestion.source_id': sourceId,
				'ingestion.trigger': trigger
			}
		},
		async () => {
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
	);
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
