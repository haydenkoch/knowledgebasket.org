import type { Actions, PageServerLoad } from './$types';
import { fail } from '@sveltejs/kit';
import { desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { importBatches, importedCandidates, sourceFetchLog, sources } from '$lib/server/db/schema';
import {
	countDueSources,
	getLatestSchedulerRunSummary
} from '$lib/server/ingestion/status-queries';
import { INGESTION_UNAVAILABLE, ingestion } from '$lib/server/ingestion/client';
import { getSourceRunHealthMetrics } from '$lib/server/ingestion/source-runs';
import { getRecentFailures } from '$lib/server/source-fetch-log';
import { listSources } from '$lib/server/admin-source-pages';
import { getSourcesForAdmin } from '$lib/server/sources';
import { adminActions, adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async () => {
	const duplicateHeavyRows = getDuplicateHeavySources();
	const lowYieldRows = getLowYieldSources();
	const [
		all,
		dueNowCount,
		latestSchedulerRun,
		recentFailures,
		adapterStats,
		duplicateHeavy,
		lowYield,
		updateHeavy,
		approvalRates,
		recentSchedulerRuns,
		repeatedErrors,
		needsCuration,
		runHealthMetrics
	] = await Promise.all([
		listSources(),
		countDueSources(),
		getLatestSchedulerRunSummary(),
		getRecentFailures(15),
		getAdapterStats(),
		duplicateHeavyRows,
		lowYieldRows,
		getUpdateHeavySources(),
		getApprovalRates(),
		getRecentSchedulerRuns(),
		getRepeatedErrors(),
		getNeedsCurationSources(duplicateHeavyRows, lowYieldRows),
		getSourceRunHealthMetrics()
	]);
	const attention = all.filter(({ state }) => state.problem);
	const listed = new Set(attention.map(({ id }) => id));

	return {
		attention,
		anySource: all.length > 0,
		dueNowCount,
		latestSchedulerRun,
		recentFailures,
		adapterStats,
		duplicateHeavy,
		lowYield,
		updateHeavy,
		approvalRates,
		recentSchedulerRuns,
		repeatedErrors,
		// Sources in the list above already say what is wrong.
		tidy: needsCuration.rows.filter(({ sourceId }) => !listed.has(sourceId)),
		ingestionUnavailable: needsCuration.validated ? null : INGESTION_UNAVAILABLE,
		runHealthMetrics
	};
});

function ingestionFailure(error: unknown) {
	console.error('[admin/sources/health] ingestion Worker call failed', error);
	return fail(503, { error: INGESTION_UNAVAILABLE });
}

export const actions: Actions = adminActions({
	runDueNow: async ({ locals }) => {
		try {
			const runResult = await ingestion().runDue(locals.user?.id ?? null);
			return { success: true, runResult };
		} catch (error) {
			return ingestionFailure(error);
		}
	},
	retrySource: async ({ request, locals }) => {
		const formData = await request.formData();
		const sourceId = (formData.get('sourceId') as string | null)?.trim();
		if (!sourceId) return fail(400, { error: 'Source ID is required' });

		let retryResult;
		try {
			retryResult = await ingestion().retrySource(sourceId, locals.user?.id ?? null);
		} catch (error) {
			return ingestionFailure(error);
		}
		if (!retryResult.success)
			return fail(400, { error: retryResult.error ?? 'Source run failed', retryResult });
		return { success: true, retryResult };
	}
});

async function getAdapterStats() {
	const rows = await db
		.select({
			adapterType: sources.adapterType,
			successes: sql<number>`count(*) filter (where ${sourceFetchLog.status} = 'success')::int`,
			failures: sql<number>`count(*) filter (where ${sourceFetchLog.status} in ('failure', 'timeout', 'partial'))::int`,
			totalSources: sql<number>`count(distinct ${sources.id})::int`
		})
		.from(sources)
		.leftJoin(sourceFetchLog, eq(sources.id, sourceFetchLog.sourceId))
		.where(sql`${sources.adapterType} is not null`)
		.groupBy(sources.adapterType)
		.orderBy(desc(sql`count(*) filter (where ${sourceFetchLog.status} = 'success')`));

	return rows.map((row) => ({
		adapterType: row.adapterType ?? 'unknown',
		successes: row.successes,
		failures: row.failures,
		totalSources: row.totalSources
	}));
}

async function getDuplicateHeavySources() {
	const rows = await db
		.select({
			sourceId: sources.id,
			sourceName: sources.name,
			duplicateRatio: sql<number>`round((sum(${importBatches.itemsDuplicate})::numeric / greatest(sum(${importBatches.itemsNormalized}), 1))::numeric, 3)`,
			totalDuplicate: sql<number>`sum(${importBatches.itemsDuplicate})::int`,
			totalNormalized: sql<number>`sum(${importBatches.itemsNormalized})::int`
		})
		.from(importBatches)
		.innerJoin(sources, eq(importBatches.sourceId, sources.id))
		.groupBy(sources.id, sources.name)
		.having(sql`sum(${importBatches.itemsNormalized}) > 0`)
		.orderBy(
			desc(
				sql`sum(${importBatches.itemsDuplicate})::numeric / greatest(sum(${importBatches.itemsNormalized}), 1)`
			)
		)
		.limit(10);

	return rows;
}

async function getLowYieldSources() {
	const rows = await db
		.select({
			sourceId: sources.id,
			sourceName: sources.name,
			yieldRatio: sql<number>`round((sum(${importBatches.itemsNew})::numeric / greatest(sum(${importBatches.itemsFetched}), 1))::numeric, 3)`,
			totalFetched: sql<number>`sum(${importBatches.itemsFetched})::int`,
			totalNew: sql<number>`sum(${importBatches.itemsNew})::int`
		})
		.from(importBatches)
		.innerJoin(sources, eq(importBatches.sourceId, sources.id))
		.groupBy(sources.id, sources.name)
		.having(sql`sum(${importBatches.itemsFetched}) > 0`)
		.orderBy(
			sql`sum(${importBatches.itemsNew})::numeric / greatest(sum(${importBatches.itemsFetched}), 1) asc`
		)
		.limit(10);

	return rows;
}

async function getUpdateHeavySources() {
	const rows = await db
		.select({
			sourceId: sources.id,
			sourceName: sources.name,
			updateRatio: sql<number>`round((sum(${importBatches.itemsUpdated})::numeric / greatest(sum(${importBatches.itemsNormalized}), 1))::numeric, 3)`,
			totalUpdated: sql<number>`sum(${importBatches.itemsUpdated})::int`,
			totalNormalized: sql<number>`sum(${importBatches.itemsNormalized})::int`
		})
		.from(importBatches)
		.innerJoin(sources, eq(importBatches.sourceId, sources.id))
		.groupBy(sources.id, sources.name)
		.having(sql`sum(${importBatches.itemsNormalized}) > 0`)
		.orderBy(
			desc(
				sql`sum(${importBatches.itemsUpdated})::numeric / greatest(sum(${importBatches.itemsNormalized}), 1)`
			)
		)
		.limit(10);

	return rows;
}

async function getApprovalRates() {
	const rows = await db
		.select({
			sourceId: sources.id,
			sourceName: sources.name,
			approvalRatio: sql<number>`round((count(*) filter (where ${importedCandidates.status} in ('approved', 'auto_approved'))::numeric / greatest(count(*), 1))::numeric, 3)`,
			totalReviewed: sql<number>`count(*)::int`,
			totalApproved: sql<number>`count(*) filter (where ${importedCandidates.status} in ('approved', 'auto_approved'))::int`
		})
		.from(importedCandidates)
		.innerJoin(sources, eq(importedCandidates.sourceId, sources.id))
		.where(inArray(importedCandidates.status, ['approved', 'auto_approved', 'rejected']))
		.groupBy(sources.id, sources.name)
		.orderBy(sql`count(*) desc`)
		.limit(10);

	return rows;
}

async function getRecentSchedulerRuns(limit = 6) {
	const batches = await db
		.select({
			id: importBatches.id,
			sourceId: importBatches.sourceId,
			sourceName: sources.name,
			status: importBatches.status,
			startedAt: importBatches.startedAt,
			completedAt: importBatches.completedAt,
			itemsNew: importBatches.itemsNew,
			itemsUpdated: importBatches.itemsUpdated,
			errors: importBatches.errors
		})
		.from(importBatches)
		.innerJoin(sources, eq(importBatches.sourceId, sources.id))
		.orderBy(desc(importBatches.startedAt))
		.limit(100);

	const grouped = new Map<
		string,
		Array<{
			id: string;
			sourceId: string;
			sourceName: string;
			status: string;
			startedAt: Date;
			completedAt: Date | null;
			itemsNew: number;
			itemsUpdated: number;
			errors: unknown;
		}>
	>();

	for (const batch of batches) {
		const meta = Array.isArray(batch.errors)
			? batch.errors.find(
					(entry) =>
						entry && typeof entry === 'object' && (entry as { stage?: string }).stage === 'meta'
				)
			: null;
		if (!meta || typeof meta !== 'object') continue;
		const runId = (meta as { trigger_run_id?: string }).trigger_run_id;
		if (!runId) continue;
		const existing = grouped.get(runId) ?? [];
		existing.push(batch);
		grouped.set(runId, existing);
	}

	return Array.from(grouped.entries())
		.slice(0, limit)
		.map(([triggerRunId, rows]) => ({
			triggerRunId,
			startedAt:
				rows.map((row) => row.startedAt).sort((a, b) => a.getTime() - b.getTime())[0] ?? null,
			completedAt:
				rows
					.map((row) => row.completedAt)
					.filter((value): value is Date => value instanceof Date)
					.sort((a, b) => b.getTime() - a.getTime())[0] ?? null,
			totalSources: rows.length,
			totalNew: rows.reduce((sum, row) => sum + row.itemsNew, 0),
			totalUpdated: rows.reduce((sum, row) => sum + row.itemsUpdated, 0)
		}));
}

async function getRepeatedErrors() {
	return db
		.select({
			sourceId: sources.id,
			sourceName: sources.name,
			errorCategory: sourceFetchLog.errorCategory,
			errorMessage: sourceFetchLog.errorMessage,
			count: sql<number>`count(*)::int`
		})
		.from(sourceFetchLog)
		.innerJoin(sources, eq(sourceFetchLog.sourceId, sources.id))
		.where(sql`${sourceFetchLog.status} in ('failure', 'timeout', 'partial')`)
		.groupBy(sources.id, sources.name, sourceFetchLog.errorCategory, sourceFetchLog.errorMessage)
		.orderBy(desc(sql`count(*)`))
		.limit(12);
}

async function getNeedsCurationSources(
	duplicateHeavyRows: ReturnType<typeof getDuplicateHeavySources>,
	lowYieldRows: ReturnType<typeof getLowYieldSources>
) {
	const [automated, duplicateHeavy, lowYield] = await Promise.all([
		getSourcesForAdmin({ limit: 100, sort: 'checked' }),
		duplicateHeavyRows,
		lowYieldRows
	]);

	const duplicateMap = new Map(duplicateHeavy.map((row) => [row.sourceId, row]));
	const lowYieldMap = new Map(lowYield.map((row) => [row.sourceId, row]));

	const sourcesToCheck = automated.items.filter((source) => source.adapterType);
	// Config checks run in the ingestion Worker; without it the other reasons still show.
	const validations = await Promise.resolve()
		.then(() => ingestion().validateSources(sourcesToCheck))
		.catch((error: unknown) => {
			console.error('[admin/sources/health] could not validate source configs', error);
			return null;
		});
	const rows = sourcesToCheck
		.map((source, index) => {
			const validation = validations?.[index];
			const reasons: string[] = [];
			if (validation && !validation.valid) reasons.push('invalid config');
			if (source.healthStatus === 'broken' || source.healthStatus === 'auth_required') {
				reasons.push(source.healthStatus.replace(/_/g, ' '));
			}
			if (source.quarantined) reasons.push('quarantined');
			if (
				duplicateMap.get(source.id)?.duplicateRatio != null &&
				duplicateMap.get(source.id)!.duplicateRatio >= 0.7
			) {
				reasons.push('duplicate heavy');
			}
			if (
				lowYieldMap.get(source.id)?.yieldRatio != null &&
				lowYieldMap.get(source.id)!.yieldRatio <= 0.2
			) {
				reasons.push('low yield');
			}
			return {
				sourceId: source.id,
				sourceName: source.name,
				adapterType: source.adapterType,
				healthStatus: source.healthStatus,
				valid: validation?.valid ?? null,
				reasons
			};
		})
		.filter((source) => source.reasons.length > 0)
		.slice(0, 12);
	return { rows, validated: validations !== null };
}
