import { and, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { AdvisoryLockLostError } from '$lib/server/db/advisory-lock';
import {
	importBatches,
	importedCandidates,
	sourceFetchLog,
	sourceRecordLinks,
	sources
} from '$lib/server/db/schema';
import { suggestOrganizationMatches } from '$lib/server/organizations';
import { suggestVenueMatches } from '$lib/server/venues';
import { approveCandidate } from '$lib/server/import-candidates';
import {
	isRollingFundingStatus,
	markListingsConfirmed,
	postedTooLongAgo
} from '$lib/server/content-expiry';
import { isDeadlinePast, SITE_TIME_ZONE, zonedParts, zonedTime } from '$lib/utils/deadline';
import {
	applyBestImage,
	computeConfidence,
	computeQualityFlags,
	addUrlEvidence,
	addFieldProvenance
} from './evidence';
import { applyAiEnrichment, enrichmentKey, shouldRunAiEnrichment } from './ai-enrichment';
import { listingText } from './descriptions';
import { enrichNormalizedRecords } from './detail-enrichment';
import { tidyPlaces, UNDATED_EVENT_MESSAGE } from './shared';
import {
	compositeKey,
	contentFingerprint,
	createDedupeLookup,
	normalizeUrl,
	readSourceLinks,
	runDedupeStrategies,
	sourceChangeHash,
	legacySourceChangeHashes,
	sourceItemKey
} from './dedupe';
import { adapterRegistry } from './registry';
import { createSourceRun, recordSourceRunStages, updateSourceRun } from './source-runs';
import { computeCandidatePriority, computeHealthStatus, computeNextCheckAt } from './status';
import {
	applyFixedValues,
	buildAdapterConfig,
	hasSkippedTitle,
	validateSourceConfig
} from './validation';
import type {
	CandidateConfidence,
	DedupeLookup,
	DedupeResult,
	EntityMatchSuggestion,
	FieldProvenanceMap,
	AdapterConfig,
	Coil,
	ImageCandidate,
	IngestionAdapter,
	IngestionExecutionOptions,
	IngestionPreviewResult,
	IngestionResult,
	IngestionStage,
	IngestionStageStatus,
	NormalizeResult,
	NormalizedRecord,
	PreviewCandidate,
	SourceRecord,
	StageDiagnostic,
	UrlEvidence,
	UrlRoleMap,
	AiExtractedFacts
} from './types';

type ParsedItem = {
	fields: Record<string, unknown>;
	sourceItemId: string | null;
	sourceItemUrl: string | null;
	positionalId?: boolean;
};

type CandidateArtifacts = {
	records: NormalizedRecord[];
	fieldProvenance: FieldProvenanceMap[];
	urlRoles: UrlRoleMap[];
	imageCandidates: ImageCandidate[][];
	extractedFacts: AiExtractedFacts[];
	qualityFlags: Array<ReturnType<typeof computeQualityFlags>>;
	confidence: CandidateConfidence[];
	diagnostics: Array<Record<string, unknown>>;
};

/** Dedupe strategies that identify the exact published listing a source still shows. */
const CONFIRMING_STRATEGIES: ReadonlySet<string> = new Set([
	'external_id',
	'url_match',
	'content_hash'
]);

/**
 * Published jobs and funding that this run saw still listed at the source.
 * Only exact identity counts: a fuzzy title or a composite key (title,
 * employer, state) can point at a different listing. Because dedupe stops at
 * the first strategy that matches, the source item id, URL and content
 * fingerprint are checked directly when dedupe settled on a looser match.
 */
export async function findConfirmedListings(
	sourceId: string,
	candidates: Pick<PreviewCandidate, 'normalizedData' | 'dedupe' | 'sourceItemId'>[],
	lookup: Pick<DedupeLookup, 'byExternalId' | 'byUrl' | 'byFingerprint'> = createDedupeLookup()
): Promise<{ jobs: string[]; funding: string[] }> {
	const confirmed = { jobs: new Set<string>(), funding: new Set<string>() };
	for (const candidate of candidates) {
		const coil = candidate.normalizedData.coil;
		if (coil !== 'jobs' && coil !== 'funding') continue;
		const { match } = candidate.dedupe;
		let publishedRecordId =
			match && CONFIRMING_STRATEGIES.has(match.strategy) ? match.publishedRecordId : null;
		if (!publishedRecordId && candidate.sourceItemId) {
			publishedRecordId =
				(await lookup.byExternalId(sourceId, candidate.sourceItemId))?.publishedRecordId ?? null;
		}
		const url = normalizeUrl(candidate.normalizedData.url);
		if (!publishedRecordId && url) {
			publishedRecordId = (await lookup.byUrl(coil, url))?.publishedRecordId ?? null;
		}
		if (!publishedRecordId) {
			publishedRecordId =
				(await lookup.byFingerprint(coil, contentFingerprint(candidate.normalizedData)))
					?.publishedRecordId ?? null;
		}
		if (publishedRecordId) confirmed[coil].add(publishedRecordId);
	}
	return { jobs: [...confirmed.jobs], funding: [...confirmed.funding] };
}

/** Candidates still waiting on a reviewer. Matches the open-item unique indexes. */
const OPEN_CANDIDATE_STATUSES = ['pending_review', 'needs_info'] as const;

/**
 * Quality flags that send an item to review even from a trusted source: any
 * error, warnings where the import or AI enrichment disagreed with itself, and
 * links that only AI enrichment supplied.
 */
const AUTO_PUBLISH_BLOCKING_FLAGS: ReadonlySet<string> = new Set([
	'detail_enrichment_failed',
	'conflicting_dates',
	'ai_detected_conflict',
	'ai_suggested_link',
	'low_confidence'
]);

export async function previewSource(sourceId: string): Promise<IngestionPreviewResult> {
	const source = await loadSourceRecord(sourceId);
	return runPreview(source);
}

export async function ingestSource(
	sourceId: string,
	options: IngestionExecutionOptions = {}
): Promise<IngestionResult> {
	const source = await loadSourceRecord(sourceId);
	const started: StartedRows = {};
	try {
		return await runIngestion(source, options, started);
	} catch (error) {
		// Without the lock another runner may own these rows; the stale sweep closes them.
		if (!(error instanceof AdvisoryLockLostError)) {
			await recordCrashedRun(source, started, error).catch((failure) =>
				console.error('[ingestion] could not record a crashed run', failure)
			);
		}
		throw error;
	}
}

type StartedRows = { runId?: string; batchId?: string };

/**
 * A run that throws would otherwise stay `running`, leave the source looking
 * healthy and never advance `nextCheckAt`, so it is fetched again on every pass.
 */
async function recordCrashedRun(source: SourceRecord, started: StartedRows, error: unknown) {
	const now = new Date();
	const message = (error instanceof Error ? error.message : 'Source run failed').slice(0, 500);
	if (started.batchId) {
		await db
			.update(importBatches)
			.set({ status: 'failed', completedAt: now })
			.where(eq(importBatches.id, started.batchId));
	}
	if (started.runId) {
		await updateSourceRun(started.runId, { status: 'failed', completedAt: now, errors: [message] });
	}
	await updateSourceRuntimeState(source, {
		now,
		success: false,
		contentChanged: null,
		contentHash: null,
		errorCategory: null
	});
}

async function runIngestion(
	source: SourceRecord,
	options: IngestionExecutionOptions,
	started: StartedRows
): Promise<IngestionResult> {
	const preview = await runPreview(source);
	const now = new Date();
	const errors = collectPreviewErrors(preview);
	const contentChanged = preview.fetchResult.contentHash
		? preview.fetchResult.contentHash !== source.lastContentHash
		: null;

	const trigger = options.trigger ?? 'manual_import';
	const triggerRunId = options.triggerRunId ?? null;
	const triggeredBy = options.triggeredBy ?? null;

	await options.assertLockHeld?.();
	const sourceRun = await createSourceRun({
		sourceId: source.id,
		trigger,
		triggerRunId,
		triggeredBy,
		adapterType: preview.adapterType,
		adapterVersion: source.adapterVersion ?? '2026-04-ingestion-hardening',
		fetchUrl: source.fetchUrl ?? source.sourceUrl
	});
	started.runId = sourceRun.id;

	await recordSourceRunStages(sourceRun.id, preview.stages);

	let fetchLogId: string | null = null;
	let batchId: string | null = null;
	let autoApprovedCount = 0;

	if (!preview.fetchResult.success) {
		const [fetchLog] = await db
			.insert(sourceFetchLog)
			.values({
				sourceId: source.id,
				status: preview.fetchResult.status,
				httpStatusCode: preview.fetchResult.httpStatusCode,
				responseTimeMs: preview.fetchResult.responseTimeMs,
				contentHash: preview.fetchResult.contentHash,
				contentChanged,
				itemsFound: 0,
				itemsNew: 0,
				errorMessage: preview.fetchResult.errorMessage,
				errorCategory: preview.fetchResult.errorCategory,
				responseBytes: preview.fetchResult.contentSizeBytes
			})
			.returning({ id: sourceFetchLog.id });
		fetchLogId = fetchLog?.id ?? null;

		await updateSourceRuntimeState(source, {
			now,
			success: false,
			contentChanged,
			contentHash: preview.fetchResult.contentHash,
			errorCategory: preview.fetchResult.errorCategory
		});

		await updateSourceRun(sourceRun.id, {
			status: 'failed',
			completedAt: now,
			durationMs: preview.durationMs,
			contentHash: preview.fetchResult.contentHash,
			contentChanged,
			errors,
			metrics: buildRunMetrics(preview)
		});

		return {
			...preview,
			success: false,
			batchId,
			fetchLogId,
			candidatesCreated: 0,
			duplicatesSkipped: 0,
			updatesQueued: 0,
			autoApprovedCount,
			errors
		};
	}

	// A 200 whose body is empty or cannot be parsed is still a failed check.
	const parsed = preview.parseResult?.success === true;
	if (!parsed && errors.length === 0) errors.push('The source returned no content.');
	const dedupeCounts = countDedupeResults(preview.candidates);
	const [fetchLog] = await db
		.insert(sourceFetchLog)
		.values({
			sourceId: source.id,
			status: !parsed
				? 'failure'
				: preview.parseResult?.errors.length || preview.normalizeResult?.errors.length
					? 'partial'
					: 'success',
			httpStatusCode: preview.fetchResult.httpStatusCode,
			responseTimeMs: preview.fetchResult.responseTimeMs,
			contentHash: preview.fetchResult.contentHash,
			contentChanged,
			itemsFound: preview.parseResult?.totalFound ?? 0,
			itemsNew: dedupeCounts.new,
			errorMessage: errors[0] ?? null,
			errorCategory: !parsed || preview.parseResult?.errors.length ? 'parse' : null,
			responseBytes: preview.fetchResult.contentSizeBytes
		})
		.returning({ id: sourceFetchLog.id });
	fetchLogId = fetchLog?.id ?? null;

	const [batch] = await db
		.insert(importBatches)
		.values({
			sourceId: source.id,
			sourceRunId: sourceRun.id,
			fetchLogId,
			status: 'running',
			itemsFetched: preview.parseResult?.totalFound ?? 0,
			itemsParsed: preview.parseResult?.items.length ?? 0,
			itemsNormalized: preview.normalizeResult?.records.length ?? 0,
			itemsNew: dedupeCounts.new,
			itemsDuplicate: dedupeCounts.duplicate,
			itemsUpdated: dedupeCounts.update,
			itemsFailed:
				(preview.parseResult?.errors.length ?? 0) + (preview.normalizeResult?.errors.length ?? 0),
			errors: buildBatchErrors(preview, {
				trigger,
				triggerRunId,
				triggeredBy,
				sourceSlug: source.slug
			})
		})
		.returning({ id: importBatches.id });
	batchId = batch?.id ?? null;
	started.batchId = batch?.id;

	// Listings the source still shows are still live; restart their expiry clock.
	try {
		const confirmed = await findConfirmedListings(source.id, preview.candidates);
		await markListingsConfirmed('jobs', confirmed.jobs);
		await markListingsConfirmed('funding', confirmed.funding);
	} catch (error) {
		console.error('[ingestion] could not record confirmed listings', error);
	}

	let candidatesCreated = 0;
	let updatesQueued = 0;
	const leftOut: Record<LeaveOutReason, number> = { ended: 0, closed: 0, title: 0 };
	if (batchId) {
		await options.assertLockHeld?.();
		await touchSourceLinks(preview.candidates, now);
		const waitingItems = await readWaitingItems(source.id);
		for (const candidate of preview.candidates) {
			// Checked per candidate, so a run that loses its lock stops within
			// one candidate's writes rather than finishing the whole batch.
			const itemKey = sourceItemKey(candidate) ?? '';
			if (candidate.dedupe.result === 'duplicate') {
				if (candidate.dedupe.sourceLink && waitingItems.has(itemKey)) {
					await options.assertLockHeld?.();
					await retireSupersededCandidates(source.id, candidate);
				}
				continue;
			}
			// A feed can list an item twice; the later version may withdraw this one.
			waitingItems.add(itemKey);
			await options.assertLockHeld?.();
			// One item that cannot be saved must not block the rest, on this run and
			// every later one; it is reported on the run instead.
			try {
				const written = await upsertImportedCandidate(source, batchId, candidate);
				if (written.leftOut) leftOut[written.leftOut] += 1;
				const queued = written.outcome === 'created' || written.outcome === 'refreshed';
				// An unchanged item still waiting gets another chance at automatic
				// approval: an earlier attempt may have failed, or automatic
				// publishing may have been turned on since. needs_info stays with
				// the reviewer.
				const waiting = written.outcome === 'unchanged' && written.status === 'pending_review';
				if (!queued && !waiting) continue;
				if (queued) {
					candidatesCreated += 1;
					if (candidate.dedupe.result === 'update') updatesQueued += 1;
				}
				// A retry is judged on the saved item, which is what gets published.
				const judged = queued ? candidate : persistedForApproval(candidate, written.persisted);
				if (written.id && judged && shouldAutoApproveCandidate(source, judged, options)) {
					const approved = await approveCandidate(written.id, null, {
						reviewNotes: 'Auto-approved by source-ops scheduler',
						allowAmbiguous: false,
						automatic: true
					});
					if (approved) autoApprovedCount += 1;
				}
			} catch (error) {
				if (error instanceof AdvisoryLockLostError) throw error;
				const label = candidate.sourceItemId ?? candidate.sourceItemUrl ?? 'an item';
				// The database's own reason, not the failed query with the item's data in it.
				const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
				const reason = cause instanceof Error ? cause.message : 'unknown error';
				errors.push(
					`${label} could not be saved: ${reason}`.replaceAll('\u0000', '').slice(0, 500)
				);
			}
		}
	}

	await options.assertLockHeld?.();
	await db
		.update(importBatches)
		.set({
			status: parsed ? 'completed' : 'failed',
			completedAt: new Date()
		})
		.where(eq(importBatches.id, batchId!));

	await updateSourceRuntimeState(source, {
		now,
		success: parsed,
		contentChanged,
		contentHash: preview.fetchResult.contentHash,
		errorCategory: !parsed || preview.parseResult?.errors.length ? 'parse' : null,
		itemsImportedDelta: candidatesCreated
	});

	await updateSourceRun(sourceRun.id, {
		status: errors.length > 0 ? 'failed' : 'completed',
		completedAt: now,
		durationMs: preview.durationMs,
		contentHash: preview.fetchResult.contentHash,
		contentChanged,
		itemsFetched: preview.parseResult?.totalFound ?? 0,
		itemsParsed: preview.parseResult?.items.length ?? 0,
		itemsNormalized: preview.normalizeResult?.records.length ?? 0,
		itemsNew: dedupeCounts.new,
		itemsDuplicate: dedupeCounts.duplicate,
		itemsUpdated: dedupeCounts.update,
		itemsFailed:
			(preview.parseResult?.errors.length ?? 0) + (preview.normalizeResult?.errors.length ?? 0),
		candidatesCreated,
		autoApprovedCount,
		warnings: preview.stages.flatMap((stage) => stage.warnings),
		errors,
		metrics: {
			...buildRunMetrics(preview),
			endedEventsSkipped: leftOut.ended,
			closedListingsSkipped: leftOut.closed,
			titlesSkipped: leftOut.title
		}
	});

	return {
		...preview,
		success: parsed,
		batchId,
		fetchLogId,
		candidatesCreated,
		duplicatesSkipped: dedupeCounts.duplicate,
		updatesQueued,
		autoApprovedCount,
		errors
	};
}

async function runPreview(source: SourceRecord): Promise<IngestionPreviewResult> {
	const adapter = getAdapterForSource(source);
	const config = buildAdapterConfig(source);
	const stages: StageDiagnostic[] = [];
	const startedAt = Date.now();

	const fetchResult = await executeStage(
		stages,
		'fetch',
		async () => adapter.fetch(source),
		(result) => ({
			itemCount: result.success ? 1 : 0,
			errors: result.errorMessage ? [result.errorMessage] : [],
			metrics: {
				httpStatusCode: result.httpStatusCode,
				responseTimeMs: result.responseTimeMs
			}
		})
	);

	if (!fetchResult.success || !fetchResult.rawContent) {
		return {
			sourceId: source.id,
			adapterType: adapter.adapterType,
			fetchResult,
			parseResult: null,
			normalizeResult: null,
			candidates: [],
			dedupeCounts: emptyDedupeCounts(),
			durationMs: Date.now() - startedAt,
			stages
		};
	}

	const parseResult = await executeStage(
		stages,
		'discover',
		async () => adapter.parse(fetchResult.rawContent!, config),
		(result) => ({
			itemCount: result.items.length,
			errors: result.errors.map((error) => error.message)
		})
	);

	// Items the adapter cannot normalize are dropped, so every later stage pairs
	// records with sourceItems, never with parseResult.items by index.
	let sourceItems: ParsedItem[] = [];
	let normalizeResult = parseResult.success
		? await executeStage(
				stages,
				'normalize',
				async () => {
					const aligned = await normalizeAligned(
						adapter,
						parseResult.items,
						source.coils[0],
						config
					);
					sourceItems = aligned.items;
					return aligned.result;
				},
				(result) => ({
					itemCount: result.records.length,
					errors: result.errors.map((error) => error.message)
				})
			)
		: null;

	if (!parseResult.success || !normalizeResult) {
		return {
			sourceId: source.id,
			adapterType: adapter.adapterType,
			fetchResult,
			parseResult,
			normalizeResult,
			candidates: [],
			dedupeCounts: emptyDedupeCounts(),
			durationMs: Date.now() - startedAt,
			stages
		};
	}

	let enrichment = await executeStage(
		stages,
		'detail_enrich',
		async () => enrichNormalizedRecords(config, sourceItems, normalizeResult!.records),
		(result) => ({
			itemCount: result.records.length,
			warnings: result.warnings,
			metrics: {
				imageCandidateCount: result.imageCandidates.reduce((sum, items) => sum + items.length, 0)
			}
		})
	);

	// One warning for each failed page, in the same order.
	const failedPages = enrichment.diagnostics.flatMap((item, index) =>
		item.detailEnrichmentFailed ? [index] : []
	);
	const dated = dropUndatedEvents(sourceItems, enrichment);
	sourceItems = dated.sourceItems;
	const fullDescriptions = dated.enrichment.records.map((record) => record.description);
	enrichment = { ...dated.enrichment, records: dated.enrichment.records.map(withListingText) };

	normalizeResult = {
		...normalizeResult,
		records: enrichment.records,
		errors: [
			...normalizeResult.errors,
			...enrichment.warnings.map((message, index) => ({
				itemIndex: failedPages[index] ?? null,
				message,
				field: 'detailEnrichment',
				rawValue: null
			})),
			...dated.errors
		]
	};

	const structuredStageMetrics = enrichment.diagnostics.reduce(
		(sum, item) => sum + Number(item.structuredDataCount ?? 0),
		0
	);
	stages.push(
		buildSyntheticStage('structured_extract', {
			itemCount: normalizeResult.records.length,
			metrics: {
				structuredDataCount: structuredStageMetrics
			}
		})
	);

	const classified = await executeStage(
		stages,
		'link_classify',
		async () => classifyLinkArtifacts(source, sourceItems, normalizeResult!.records, enrichment),
		(result) => ({
			itemCount: result.records.length,
			metrics: {
				urlRoleCount: result.urlRoles.reduce(
					(sum, map) =>
						sum +
						Object.values(map).reduce(
							(inner, entries) => inner + ((entries as Array<unknown> | undefined)?.length ?? 0),
							0
						),
					0
				)
			}
		})
	);

	const imaged = await executeStage(
		stages,
		'image_discover',
		async () => applyImageArtifacts(sourceItems, classified),
		(result) => ({
			itemCount: result.records.length,
			metrics: {
				imageCandidateCount: result.imageCandidates.reduce((sum, items) => sum + items.length, 0)
			}
		})
	);

	// Fingerprint each item as the source listed it, before AI enrichment, whose
	// output varies between runs. Change detection compares these.
	const sourceContentHashes = imaged.records.map((record) => sourceChangeHash(record));
	const legacyContentHashes = imaged.records.map((record, index) =>
		legacySourceChangeHashes(record, fullDescriptions[index]!)
	);
	const listedContentHashes = imaged.records.map((record, index) =>
		listedHashes(record, enrichment.diagnostics[index]?.listedValues)
	);

	const aiEnriched = await executeStage(
		stages,
		'ai_enrich',
		async () => {
			if (!shouldRunAiEnrichment(source)) {
				return {
					...imaged,
					extractedFacts: imaged.records.map(() => emptyAiExtractedFacts()),
					stats: {
						attempted: 0,
						completed: 0,
						skipped: imaged.records.length,
						conflicts: 0
					}
				};
			}

			// Only a pending, untouched version can use a later run's allowance.
			const prior = await db
				.select({
					sourceItemId: importedCandidates.sourceItemId,
					sourceItemUrl: importedCandidates.sourceItemUrl,
					hash: importedCandidates.sourceContentHash,
					facts: importedCandidates.extractedFacts,
					enriched: sql<boolean>`${importedCandidates.diagnostics}->>'aiEnrichmentApplied' = 'true'`,
					status: importedCandidates.status,
					reviewedAt: importedCandidates.reviewedAt
				})
				.from(importedCandidates)
				.where(
					and(
						eq(importedCandidates.sourceId, source.id),
						inArray(importedCandidates.sourceContentHash, sourceContentHashes)
					)
				);
			const previous = new Map<string, AiExtractedFacts | null>();
			for (const row of prior) {
				if (!row.hash) continue;
				const key = enrichmentKey(row, row.hash);
				if (row.enriched) previous.set(key, row.facts as AiExtractedFacts);
				else if (row.status !== 'pending_review' || row.reviewedAt) previous.set(key, null);
			}
			// Items left out are not saved, so they would use up the allowance on every run.
			imaged.records.forEach((record, index) => {
				const key = enrichmentKey(sourceItems[index]!, sourceContentHashes[index]!);
				if (!previous.has(key) && leaveOutReason(record, sourceItems[index]!.fields, config))
					previous.set(key, null);
			});
			const enriched = await applyAiEnrichment(
				source,
				sourceItems,
				imaged.records,
				imaged.fieldProvenance,
				imaged.urlRoles,
				imaged.diagnostics,
				previous
			);
			return {
				...imaged,
				records: enriched.records.map(withListingText),
				fieldProvenance: enriched.fieldProvenance,
				urlRoles: enriched.urlRoles,
				extractedFacts: enriched.extractedFacts,
				diagnostics: enriched.diagnostics,
				stats: enriched.stats
			};
		},
		(result) => ({
			status: result.stats.completed === 0 && result.stats.attempted === 0 ? 'skipped' : 'success',
			itemCount: result.records.length,
			errors: result.diagnostics
				.filter((entry) => entry.aiEnrichmentFailed === true)
				.map((entry) => String(entry.aiEnrichmentError ?? 'AI enrichment failed')),
			metrics: result.stats
		})
	);

	const matched = await executeStage(
		stages,
		'entity_match',
		async () => attachEntityMatches(aiEnriched),
		(result) => ({
			itemCount: result.records.length,
			metrics: {
				entitySuggestionCount: result.confidence.reduce(
					(sum, entry) => sum + (entry.entities?.length ?? 0),
					0
				)
			}
		})
	);

	const flagged = await executeStage(
		stages,
		'quality_flag',
		async () => applyQualityArtifacts(matched),
		(result) => ({
			itemCount: result.records.length,
			metrics: {
				flagCount: result.qualityFlags.reduce((sum, flags) => sum + flags.length, 0)
			}
		})
	);

	const candidates = await executeStage(
		stages,
		'dedupe',
		async () =>
			buildPreviewCandidates(source, sourceItems, flagged.records, sourceContentHashes, {
				legacyContentHashes,
				listedContentHashes,
				fieldProvenance: flagged.fieldProvenance,
				urlRoles: flagged.urlRoles,
				imageCandidates: flagged.imageCandidates,
				extractedFacts: flagged.extractedFacts,
				qualityFlags: flagged.qualityFlags,
				confidence: flagged.confidence,
				diagnostics: flagged.diagnostics
			}),
		(result) => ({
			itemCount: result.length,
			metrics: countDedupeResults(result)
		})
	);

	return {
		sourceId: source.id,
		adapterType: adapter.adapterType,
		fetchResult,
		parseResult,
		normalizeResult: {
			...normalizeResult,
			records: flagged.records
		},
		candidates,
		dedupeCounts: countDedupeResults(candidates),
		durationMs: Date.now() - startedAt,
		stages
	};
}

/**
 * Events the listing gave no date for wait for detail enrichment to supply
 * one. Drop any that still have none rather than invent a date, keeping the
 * items and enrichment artifacts aligned with the records that remain.
 */
export function dropUndatedEvents(
	sourceItems: ParsedItem[],
	enrichment: Awaited<ReturnType<typeof enrichNormalizedRecords>>
) {
	const undated = enrichment.records.flatMap((record, index) =>
		record.coil === 'events' && !record.start_date ? [index] : []
	);
	const errors = undated.map((index) => ({
		itemIndex: index,
		message: UNDATED_EVENT_MESSAGE,
		field: 'start_date',
		rawValue: sourceItems[index]?.fields ?? null
	}));
	if (undated.length === 0) return { sourceItems, enrichment, errors };
	const keep = (_: unknown, index: number) => !undated.includes(index);
	return {
		sourceItems: sourceItems.filter(keep),
		enrichment: {
			...enrichment,
			records: enrichment.records.filter(keep),
			fieldProvenance: enrichment.fieldProvenance.filter(keep),
			urlRoles: enrichment.urlRoles.filter(keep),
			imageCandidates: enrichment.imageCandidates.filter(keep),
			diagnostics: enrichment.diagnostics.filter(keep)
		},
		errors
	};
}

/**
 * True only for an event that is clearly over. A day with no time, or a start with no end, runs to
 * the end of that day in the event's time zone. A repeating event may still have dates to come.
 */
export function eventHasEnded(record: NormalizedRecord, now = new Date()): boolean {
	if (record.coil !== 'events' || record.is_recurring || record.recurrence_rule) return false;
	const start = new Date(record.start_date);
	const end = new Date(record.end_date || record.start_date);
	if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return false;
	const dateOnly = record.is_all_day ?? end.getTime() % 86_400_000 === 0;
	if (!dateOnly && end > start) return end <= now;

	let timeZone = record.timezone || SITE_TIME_ZONE;
	try {
		zonedParts(now, timeZone);
	} catch {
		// Calendars also use names of their own, such as "Pacific Standard Time".
		timeZone = SITE_TIME_ZONE;
	}
	const last = end > start ? end : start;
	const { year, month, day } = zonedParts(last, dateOnly ? 'UTC' : timeZone);
	return zonedTime(year, month, day + 1, 0, timeZone) <= now;
}

/**
 * An ended event to leave out of the queue. A feed item with no event date takes the day it was
 * posted, which is always past and says nothing about when the event is. A date from the detail
 * page is an all-day one, so it counts even when it is the same day.
 */
function isPastEvent(record: NormalizedRecord, fields: Record<string, unknown>) {
	if (record.coil !== 'events') return false;
	const onlyPostDate =
		!fields.start_date &&
		!fields.event_date &&
		record.start_date === fields.published_at &&
		!record.is_all_day;
	return !onlyPostDate && eventHasEnded(record);
}

type LeaveOutReason = 'ended' | 'closed' | 'title';

/**
 * Why a new item does not go into the queue: its title is one the source is set to skip, its event
 * is over, or approval would refuse it because applications have closed. Null when it belongs there.
 */
export function leaveOutReason(
	record: NormalizedRecord,
	fields: Record<string, unknown>,
	config: AdapterConfig
): LeaveOutReason | null {
	if (hasSkippedTitle(record, config)) return 'title';
	if (isPastEvent(record, fields)) return 'ended';
	const closed =
		record.coil === 'jobs'
			? record.closing_date
				? isDeadlinePast(record.closing_date)
				: Boolean(record.posted_date) && postedTooLongAgo(new Date(record.posted_date!))
			: record.coil === 'funding' &&
				(record.status === 'closed' ||
					(!isRollingFundingStatus(record.status) && isDeadlinePast(record.deadline)));
	return closed ? 'closed' : null;
}

function withListingText(record: NormalizedRecord): NormalizedRecord {
	const description = listingText(record.description);
	return tidyPlaces(description === record.description ? record : { ...record, description });
}

/**
 * The hashes this record had before its own page filled it in, so that a listing a reviewer
 * rejected then is still recognised.
 */
export function listedHashes(record: NormalizedRecord, listedValues: unknown): string[] {
	if (!listedValues) return [];
	const listed = { ...record, ...(listedValues as object) } as NormalizedRecord;
	const shortened = withListingText(listed);
	return [sourceChangeHash(shortened), ...legacySourceChangeHashes(shortened, listed.description)];
}

/**
 * Normalize one item at a time so each record stays paired with the item it
 * came from. Adapters drop items they cannot normalize, which would otherwise
 * shift every later record onto the wrong source id and URL.
 */
export async function normalizeAligned(
	adapter: IngestionAdapter,
	items: ParsedItem[],
	coil: Coil,
	config: AdapterConfig
): Promise<{ result: NormalizeResult; items: ParsedItem[] }> {
	const records: NormalizedRecord[] = [];
	const errors: NormalizeResult['errors'] = [];
	const aligned: ParsedItem[] = [];
	for (let index = 0; index < items.length; index += 1) {
		const item = items[index]!;
		const single = await adapter.normalize([item], coil, config);
		errors.push(...single.errors.map((error) => ({ ...error, itemIndex: index })));
		if (single.records.length === 1) {
			records.push(applyFixedValues(single.records[0]!, config));
			aligned.push(item);
		} else if (single.records.length > 1) {
			errors.push({
				itemIndex: index,
				message: 'The adapter returned more than one record for this item',
				field: null,
				rawValue: item.fields
			});
		}
	}
	return { result: { success: errors.length === 0, records, errors }, items: aligned };
}

async function buildPreviewCandidates(
	source: SourceRecord,
	parsedItems: ParsedItem[],
	normalizedRecords: NormalizedRecord[],
	sourceContentHashes: string[],
	artifacts: Omit<CandidateArtifacts, 'records'> & {
		legacyContentHashes: string[][];
		listedContentHashes: string[][];
	}
): Promise<PreviewCandidate[]> {
	const sourceLinks = await readSourceLinks(source.id, parsedItems);
	const dedupeLookup: DedupeLookup = {
		...createDedupeLookup(),
		bySourceLink: async (_, item) => sourceLinks.get(sourceItemKey(item) ?? '') ?? null
	};
	const candidates: PreviewCandidate[] = [];

	for (let index = 0; index < normalizedRecords.length; index += 1) {
		const normalizedData = normalizedRecords[index]!;
		const parsedItem = parsedItems[index]!;
		const fingerprint = contentFingerprint(normalizedData);
		const sourceContentHash = sourceContentHashes[index] ?? fingerprint;
		const legacyContentHashes = artifacts.legacyContentHashes[index];
		const listedContentHashes = artifacts.listedContentHashes[index];
		const key = compositeKey(normalizedData);
		const dedupe = await runDedupeStrategies(
			source.dedupeStrategies,
			normalizedData,
			source.id,
			dedupeLookup,
			{
				externalId: parsedItem.sourceItemId,
				sourceItemUrl: parsedItem.sourceItemUrl,
				sourceContentHash,
				legacyContentHashes
			}
		);

		candidates.push({
			index,
			rawData: parsedItem.fields,
			normalizedData,
			sourceItemId: parsedItem.sourceItemId,
			sourceItemUrl: parsedItem.sourceItemUrl,
			positionalId: parsedItem.positionalId,
			contentFingerprint: fingerprint,
			sourceContentHash,
			legacyContentHashes,
			listedContentHashes,
			compositeKeyRaw: key.raw,
			compositeKeyHash: key.hash,
			dedupe,
			priority: computeCandidatePriority(
				source.confidenceScore,
				normalizedData.coil,
				normalizedData as unknown as Record<string, unknown>
			),
			sourceAttribution: source.attributionText ?? source.name,
			expiresAt: computeCandidateExpiry(normalizedData),
			fieldProvenance: artifacts.fieldProvenance[index] ?? {},
			urlRoles: artifacts.urlRoles[index] ?? {},
			imageCandidates: artifacts.imageCandidates[index] ?? [],
			extractedFacts: artifacts.extractedFacts[index] ?? emptyAiExtractedFacts(),
			qualityFlags: artifacts.qualityFlags[index] ?? [],
			confidence: artifacts.confidence[index] ?? {},
			diagnostics: artifacts.diagnostics[index] ?? {}
		});
	}

	return candidates;
}

type CandidateWrite = {
	id: string | null;
	/**
	 * created: a new open review item. refreshed: an open item replaced by a
	 * changed version. unchanged: the open item already has this version.
	 * skipped: a reviewer rejected this version, or another source's open item
	 * has the same content, or a new item was left out (`leftOut` says why).
	 */
	outcome: 'created' | 'refreshed' | 'unchanged' | 'skipped';
	leftOut?: LeaveOutReason;
	/** The open item's review state, when the outcome is unchanged. */
	status?: (typeof importedCandidates.$inferSelect)['status'];
	/** The open item as saved, when the outcome is unchanged. */
	persisted?: PersistedCandidate;
};

type PersistedCandidate = Pick<
	typeof importedCandidates.$inferSelect,
	'dedupeResult' | 'matchedCanonicalId' | 'confidence' | 'qualityFlags'
>;

/**
 * The saved item in the shape automatic approval checks. Enrichment is not part
 * of the source hash, so this run's preview can differ from what was saved; a
 * saved match decision that no longer agrees with this run is left to review.
 */
function persistedForApproval(
	candidate: PreviewCandidate,
	persisted: PersistedCandidate | undefined
): PreviewCandidate | null {
	if (!persisted) return null;
	if (persisted.dedupeResult !== candidate.dedupe.result) return null;
	if (persisted.matchedCanonicalId !== (candidate.dedupe.match?.canonicalRecordId ?? null)) {
		return null;
	}
	return {
		...candidate,
		confidence: persisted.confidence as PreviewCandidate['confidence'],
		qualityFlags: persisted.qualityFlags as PreviewCandidate['qualityFlags']
	};
}

export async function upsertImportedCandidate(
	source: SourceRecord,
	batchId: string,
	candidate: PreviewCandidate
): Promise<CandidateWrite> {
	const existing = await findOpenCandidate(source.id, candidate);
	// A reviewer's question stands when only the reading of unknown values changed.
	// A pending item is refreshed, so it drops the values the source never gave.
	const sameVersion =
		existing?.sourceContentHash === candidate.sourceContentHash ||
		(existing?.status === 'needs_info' &&
			existing.sourceContentHash !== null &&
			candidate.legacyContentHashes?.includes(existing.sourceContentHash));
	const fillMissingFacts =
		sameVersion &&
		existing?.status === 'pending_review' &&
		!existing.reviewedAt &&
		!existing.enriched &&
		candidate.diagnostics.aiEnrichmentApplied === true;
	// A page that could not be read says nothing about the listing, so the queued version stands.
	const pageUnread = candidate.diagnostics.detailEnrichmentFailed === true;
	if (existing && (sameVersion || pageUnread) && !fillMissingFacts) {
		return { id: existing.id, outcome: 'unchanged', status: existing.status, persisted: existing };
	}
	if (
		existing &&
		existing.sourceContentHash === null &&
		(existing.status === 'needs_info' ||
			existing.contentFingerprint === candidate.contentFingerprint)
	) {
		// Queued before change detection: record the version and keep the
		// reviewer's state. A needs_info row keeps it even when AI enrichment
		// produced a different fingerprint, since that is no evidence of change.
		await db
			.update(importedCandidates)
			.set({ sourceContentHash: candidate.sourceContentHash })
			.where(
				and(
					eq(importedCandidates.id, existing.id),
					isNull(importedCandidates.sourceContentHash),
					inArray(importedCandidates.status, [...OPEN_CANDIDATE_STATUSES])
				)
			);
		return { id: existing.id, outcome: 'unchanged', status: existing.status, persisted: existing };
	}
	// Nor is a published listing changed by a page that could not be read this time.
	if (pageUnread && candidate.dedupe.result === 'update') return { id: null, outcome: 'skipped' };
	// A version a reviewer rejected never replaces anything, even when the
	// source reverts to it while a later version is waiting.
	if (await wasRejectedUnchanged(source.id, candidate)) {
		return { id: null, outcome: 'skipped' };
	}

	const values = {
		sourceId: source.id,
		batchId,
		coil: candidate.normalizedData.coil,
		status: 'pending_review' as const,
		priority: candidate.priority,
		rawData: candidate.rawData,
		normalizedData: candidate.normalizedData,
		sourceItemId: candidate.sourceItemId,
		sourceItemUrl: candidate.sourceItemUrl,
		dedupeResult: candidate.dedupe.result,
		dedupeStrategyUsed: candidate.dedupe.strategyUsed,
		matchedCanonicalId: candidate.dedupe.match?.canonicalRecordId ?? null,
		contentFingerprint: candidate.contentFingerprint,
		sourceContentHash: candidate.sourceContentHash,
		sourceAttribution: candidate.sourceAttribution,
		reviewedAt: null,
		reviewedBy: null,
		reviewNotes: null,
		rejectionReason: null,
		fieldProvenance: candidate.fieldProvenance,
		urlRoles: candidate.urlRoles,
		imageCandidates: candidate.imageCandidates,
		extractedFacts: candidate.extractedFacts,
		qualityFlags: candidate.qualityFlags,
		confidence: candidate.confidence,
		diagnostics: candidate.diagnostics,
		expiresAt: candidate.expiresAt
	};

	if (existing) {
		try {
			const [updated] = await db
				.update(importedCandidates)
				.set(values)
				.where(
					and(
						eq(importedCandidates.id, existing.id),
						fillMissingFacts
							? and(
									eq(importedCandidates.status, 'pending_review'),
									isNull(importedCandidates.reviewedAt),
									eq(importedCandidates.sourceContentHash, candidate.sourceContentHash),
									sql`${importedCandidates.diagnostics}->>'aiEnrichmentApplied' is distinct from 'true'`
								)
							: inArray(importedCandidates.status, [...OPEN_CANDIDATE_STATUSES])
					)
				)
				.returning();
			if (updated && fillMissingFacts)
				return { id: updated.id, outcome: 'unchanged', status: updated.status, persisted: updated };
			// A reviewer closed it meanwhile; the next run sees the new state.
			return updated ? { id: updated.id, outcome: 'refreshed' } : { id: null, outcome: 'skipped' };
		} catch (error) {
			if (isUniqueViolation(error)) return { id: null, outcome: 'skipped' };
			throw error;
		}
	}

	// A reviewer may have approved this item since the dedupe stage ran, which
	// makes a "new" result stale. Leave it for the next run to classify.
	if (candidate.dedupe.result === 'new' && (await hasSourceLink(source.id, candidate))) {
		return { id: null, outcome: 'skipped' };
	}

	if (candidate.dedupe.result === 'new') {
		const leftOut = leaveOutReason(
			candidate.normalizedData,
			candidate.rawData,
			buildAdapterConfig(source)
		);
		if (leftOut) return { id: null, outcome: 'skipped', leftOut };
	}

	// The open-item unique indexes turn a same-content item already queued by
	// another source, or a concurrent insert, into a no-op.
	const [created] = await db
		.insert(importedCandidates)
		.values(values)
		.onConflictDoNothing()
		.returning({ id: importedCandidates.id });
	return created ? { id: created.id, outcome: 'created' } : { id: null, outcome: 'skipped' };
}

/**
 * Which earlier candidates are the same source item: the source's own item id,
 * else the item URL it listed, else (for items with neither) the content.
 */
function sameSourceItem(candidate: PreviewCandidate) {
	if (candidate.sourceItemId) return eq(importedCandidates.sourceItemId, candidate.sourceItemId);
	if (candidate.sourceItemUrl) {
		return and(
			isNull(importedCandidates.sourceItemId),
			eq(importedCandidates.sourceItemUrl, candidate.sourceItemUrl)
		)!;
	}
	return or(
		eq(importedCandidates.sourceContentHash, candidate.sourceContentHash),
		eq(importedCandidates.contentFingerprint, candidate.contentFingerprint)
	)!;
}

/** This source's item still waiting for review. */
async function findOpenCandidate(sourceId: string, candidate: PreviewCandidate) {
	const identity = sameSourceItem(candidate);

	const [existing] = await db
		.select({
			id: importedCandidates.id,
			status: importedCandidates.status,
			reviewedAt: importedCandidates.reviewedAt,
			enriched: sql<boolean>`${importedCandidates.diagnostics}->>'aiEnrichmentApplied' = 'true'`,
			sourceContentHash: importedCandidates.sourceContentHash,
			contentFingerprint: importedCandidates.contentFingerprint,
			dedupeResult: importedCandidates.dedupeResult,
			matchedCanonicalId: importedCandidates.matchedCanonicalId,
			confidence: importedCandidates.confidence,
			qualityFlags: importedCandidates.qualityFlags
		})
		.from(importedCandidates)
		.where(
			and(
				eq(importedCandidates.sourceId, sourceId),
				identity,
				inArray(importedCandidates.status, [...OPEN_CANDIDATE_STATUSES])
			)
		)
		.limit(1);

	return existing ?? null;
}

async function hasSourceLink(sourceId: string, candidate: PreviewCandidate) {
	if (!candidate.sourceItemId && !candidate.sourceItemUrl) return false;
	const link = await createDedupeLookup().bySourceLink?.(sourceId, {
		sourceItemId: candidate.sourceItemId,
		sourceItemUrl: candidate.sourceItemUrl
	});
	return Boolean(link);
}

/**
 * A reviewer already rejected or archived this exact version from this source.
 * An update archived because the source withdrew it has no reviewer and may return.
 */
async function wasRejectedUnchanged(sourceId: string, candidate: PreviewCandidate) {
	const identity = sameSourceItem(candidate);
	// Rows rejected before change detection have no source hash; their
	// fingerprint still matches when the source has no AI enrichment.
	const sameVersion = or(
		inArray(importedCandidates.sourceContentHash, [
			candidate.sourceContentHash,
			...(candidate.legacyContentHashes ?? []),
			...(candidate.listedContentHashes ?? [])
		]),
		and(
			isNull(importedCandidates.sourceContentHash),
			eq(importedCandidates.contentFingerprint, candidate.contentFingerprint)
		)
	)!;

	const [rejected] = await db
		.select({ id: importedCandidates.id })
		.from(importedCandidates)
		.where(
			and(
				eq(importedCandidates.sourceId, sourceId),
				or(
					eq(importedCandidates.status, 'rejected'),
					and(eq(importedCandidates.status, 'archived'), isNotNull(importedCandidates.reviewedBy))
				),
				identity,
				sameVersion
			)
		)
		.limit(1);

	return Boolean(rejected);
}

/** The items from this source that have a version waiting for review, by `sourceItemKey`. */
async function readWaitingItems(sourceId: string) {
	const rows = await db
		.selectDistinct({
			sourceItemId: importedCandidates.sourceItemId,
			sourceItemUrl: importedCandidates.sourceItemUrl
		})
		.from(importedCandidates)
		.where(
			and(
				eq(importedCandidates.sourceId, sourceId),
				inArray(importedCandidates.status, [...OPEN_CANDIDATE_STATUSES])
			)
		);
	return new Set(rows.map((row) => sourceItemKey(row) ?? ''));
}

const SUPERSEDED_NOTE = 'Superseded: the source went back to the published version.';

/**
 * The source lists the version already published again, so any waiting
 * update to that item describes a version the source withdrew. Archive it so
 * a reviewer cannot publish the stale version.
 */
async function retireSupersededCandidates(sourceId: string, candidate: PreviewCandidate) {
	await db
		.update(importedCandidates)
		.set({
			status: 'archived',
			reviewedAt: new Date(),
			reviewNotes: sql`concat_ws(E'\n', ${importedCandidates.reviewNotes}, ${SUPERSEDED_NOTE}::text)`
		})
		.where(
			and(
				eq(importedCandidates.sourceId, sourceId),
				sameSourceItem(candidate),
				// Legacy candidates have no hash; <> would never match them.
				sql`${importedCandidates.sourceContentHash} is distinct from ${candidate.sourceContentHash}`,
				inArray(importedCandidates.status, [...OPEN_CANDIDATE_STATUSES])
			)
		);
}

function isUniqueViolation(error: unknown): boolean {
	const code = (error as { code?: string; cause?: { code?: string } } | null)?.code;
	const causeCode = (error as { cause?: { code?: string } } | null)?.cause?.code;
	return code === '23505' || causeCode === '23505';
}

/**
 * Record that this run saw the items the source already published. Links made
 * before change detection take the current version as their baseline, so a
 * later change shows up as an update.
 */
async function touchSourceLinks(candidates: PreviewCandidate[], now: Date) {
	const seen: string[] = [];
	for (const candidate of candidates) {
		const link = candidate.dedupe.sourceLink;
		if (!link) continue;
		seen.push(link.id);
		if (!link.contentHash && candidate.dedupe.result === 'duplicate') {
			await db
				.update(sourceRecordLinks)
				.set({ contentHash: candidate.sourceContentHash })
				.where(and(eq(sourceRecordLinks.id, link.id), isNull(sourceRecordLinks.contentHash)));
		}
	}
	if (seen.length > 0) {
		await db
			.update(sourceRecordLinks)
			.set({ lastSeenAt: now })
			.where(inArray(sourceRecordLinks.id, seen));
	}
}

async function classifyLinkArtifacts(
	source: SourceRecord,
	parsedItems: ParsedItem[],
	records: NormalizedRecord[],
	enrichment: Awaited<ReturnType<typeof enrichNormalizedRecords>>
): Promise<CandidateArtifacts> {
	const nextRecords: NormalizedRecord[] = [];
	const fieldProvenance: FieldProvenanceMap[] = [];
	const urlRoles: UrlRoleMap[] = [];
	const imageCandidates: ImageCandidate[][] = [];
	const extractedFacts: AiExtractedFacts[] = [];
	const qualityFlags: Array<ReturnType<typeof computeQualityFlags>> = [];
	const confidence: CandidateConfidence[] = [];
	const diagnostics: Array<Record<string, unknown>> = [];

	for (let index = 0; index < records.length; index += 1) {
		const record = records[index]!;
		const parsedItem = parsedItems[index];
		let map = enrichment.urlRoles[index] ?? {};
		let provenance = mergeBaseFieldProvenance(record, enrichment.fieldProvenance[index] ?? {});
		const candidateDiagnostics = {
			...(enrichment.diagnostics[index] ?? {}),
			sourceFetchUrl: source.fetchUrl ?? source.sourceUrl
		};

		if (source.fetchUrl) {
			map = addUrlEvidence(map, {
				url: source.fetchUrl,
				role: 'feed',
				source: 'feed',
				confidence: 1,
				extracted: true
			});
		}

		if (parsedItem?.sourceItemUrl) {
			map = addUrlEvidence(map, {
				url: parsedItem.sourceItemUrl,
				role: 'detail_page',
				source: 'feed',
				confidence: 0.98,
				extracted: true
			});
		}

		const directRoles = directRolesForRecord(record, parsedItem);
		for (const evidence of directRoles) {
			map = addUrlEvidence(map, evidence);
		}

		const nextRecord = applyPreferredUrls(record, map);
		if (nextRecord.url && nextRecord.url !== record.url) {
			provenance = addFieldProvenance(provenance, 'url', {
				value: nextRecord.url,
				source: 'inferred',
				confidence: 0.86,
				note: 'Preferred canonical item URL after link classification'
			});
		}

		if (
			nextRecord.coil === 'events' &&
			nextRecord.registration_url &&
			nextRecord.registration_url !== (record.coil === 'events' ? record.registration_url : null)
		) {
			provenance = addFieldProvenance(provenance, 'registration_url', {
				value: nextRecord.registration_url,
				source: 'inferred',
				confidence: 0.84,
				note: 'Preferred registration/application URL after link classification'
			});
		}

		nextRecords.push(nextRecord);
		fieldProvenance.push(provenance);
		urlRoles.push(map);
		imageCandidates.push(enrichment.imageCandidates[index] ?? []);
		extractedFacts.push(emptyAiExtractedFacts());
		qualityFlags.push([]);
		confidence.push({});
		diagnostics.push(candidateDiagnostics);
	}

	return {
		records: nextRecords,
		fieldProvenance,
		urlRoles,
		imageCandidates,
		extractedFacts,
		qualityFlags,
		confidence,
		diagnostics
	};
}

async function applyImageArtifacts(
	parsedItems: ParsedItem[],
	artifacts: CandidateArtifacts
): Promise<CandidateArtifacts> {
	const nextRecords: NormalizedRecord[] = [];
	const nextImages: ImageCandidate[][] = [];

	for (let index = 0; index < artifacts.records.length; index += 1) {
		const record = artifacts.records[index]!;
		const rawData = parsedItems[index]?.fields ?? {};
		const candidates = [...(artifacts.imageCandidates[index] ?? [])];

		if (record.image_url) {
			candidates.push({
				url: record.image_url,
				role: 'feed',
				source: 'feed',
				confidence: 0.8,
				isMeaningful: true
			});
		}

		for (const attachment of readStringArray(rawData.attachments)) {
			candidates.push({
				url: attachment,
				role: 'attachment',
				source: 'attachment',
				confidence: 0.92,
				isMeaningful: true
			});
		}

		const withImage = applyBestImage(record, candidates);
		if (withImage.image_url && withImage.image_url !== record.image_url) {
			artifacts.fieldProvenance[index] = addFieldProvenance(
				artifacts.fieldProvenance[index] ?? {},
				'image_url',
				{
					value: withImage.image_url,
					source: 'inferred',
					confidence: 0.9,
					note: 'Best image candidate selected after image discovery'
				}
			);
		}

		nextRecords.push(withImage);
		nextImages.push(candidates);
	}

	return {
		...artifacts,
		records: nextRecords,
		imageCandidates: nextImages
	};
}

/** Ask only once for the same input. Keep it short-lived: a remembered answer goes stale. */
function rememberAnswers<Input, Answer>(ask: (input: Input) => Promise<Answer>) {
	const answers = new Map<string, Promise<Answer>>();
	return (input: Input) => {
		const key = JSON.stringify(input);
		const answer = answers.get(key) ?? ask(input);
		answers.set(key, answer);
		return answer;
	};
}

async function attachEntityMatches(artifacts: CandidateArtifacts): Promise<CandidateArtifacts> {
	const nextRecords: NormalizedRecord[] = [];
	const nextConfidence: CandidateConfidence[] = [];
	// Items of one feed often share an organizer and a venue, so ask once for each.
	const matchOrganizations = rememberAnswers(suggestOrganizationMatches);
	const matchVenues = rememberAnswers(suggestVenueMatches);

	for (let index = 0; index < artifacts.records.length; index += 1) {
		const record = { ...artifacts.records[index]! };
		const map = artifacts.urlRoles[index] ?? {};
		const entitySuggestions: EntityMatchSuggestion[] = [];

		const organizationName = organizationNameForRecord(record);
		if (organizationName) {
			const orgSuggestions = await matchOrganizations({
				name: organizationName,
				website:
					firstUrl(map.organizer) ??
					firstUrl(map.canonical_item) ??
					(record.coil === 'funding' ? record.funder_url : null),
				city:
					record.coil === 'events'
						? record.location_city
						: record.coil === 'jobs'
							? record.location_city
							: undefined,
				state:
					record.coil === 'events'
						? record.location_state
						: record.coil === 'jobs'
							? record.location_state
							: undefined,
				address:
					record.coil === 'events'
						? record.location_address
						: record.coil === 'red_pages'
							? record.address
							: undefined,
				limit: 4
			});
			entitySuggestions.push(
				...orgSuggestions.map((suggestion) => ({
					entityType: 'organization' as const,
					entityId: suggestion.organization.id,
					label: suggestion.organization.name,
					score: suggestion.score,
					reasons: [...suggestion.reasons]
				}))
			);

			if ('organization_id' in record && !record.organization_id && orgSuggestions[0]?.score >= 8) {
				(record as Record<string, unknown>).organization_id = orgSuggestions[0]!.organization.id;
			}
		}

		if (record.coil === 'events') {
			const venueName = record.location_name ?? record.location_address;
			if (venueName) {
				const venueSuggestions = await matchVenues({
					name: venueName,
					address: record.location_address,
					city: record.location_city,
					state: record.location_state,
					organizationId: record.organization_id,
					limit: 4
				});
				entitySuggestions.push(
					...venueSuggestions.map((suggestion) => ({
						entityType: 'venue' as const,
						entityId: suggestion.venue.id,
						label: suggestion.venue.name,
						score: suggestion.score,
						reasons: [...suggestion.reasons]
					}))
				);
				if (!record.venue_id && venueSuggestions[0]?.score >= 8) {
					record.venue_id = venueSuggestions[0]!.venue.id;
				}
			}
		}

		nextRecords.push(record);
		nextConfidence.push({
			...(artifacts.confidence[index] ?? {}),
			entities: entitySuggestions
		});
	}

	return {
		...artifacts,
		records: nextRecords,
		confidence: nextConfidence
	};
}

async function applyQualityArtifacts(artifacts: CandidateArtifacts): Promise<CandidateArtifacts> {
	const qualityFlags = artifacts.records.map((record, index) =>
		computeQualityFlags(
			record,
			artifacts.urlRoles[index] ?? {},
			artifacts.imageCandidates[index] ?? [],
			artifacts.diagnostics[index] ?? {},
			artifacts.confidence[index],
			artifacts.extractedFacts[index]
		)
	);

	const confidence = artifacts.records.map((record, index) =>
		computeConfidence(record, qualityFlags[index]!, artifacts.confidence[index]?.entities ?? [])
	);

	return {
		...artifacts,
		qualityFlags,
		confidence
	};
}

function mergeBaseFieldProvenance(record: NormalizedRecord, existing: FieldProvenanceMap) {
	let merged = existing;
	for (const [field, value] of Object.entries(record)) {
		if (
			value === null ||
			value === undefined ||
			(Array.isArray(value) && value.length === 0) ||
			(typeof value === 'string' && value.trim().length === 0)
		) {
			continue;
		}
		merged = addFieldProvenance(merged, field, {
			value,
			source: 'feed',
			confidence: 0.82
		});
	}
	return merged;
}

function directRolesForRecord(
	record: NormalizedRecord,
	parsedItem: ParsedItem | undefined
): UrlEvidence[] {
	const roles: UrlEvidence[] = [];
	const detailUrl = normalizeUrl(parsedItem?.sourceItemUrl);

	if (record.coil === 'events') {
		if (record.url) {
			roles.push({
				url: record.url,
				role:
					detailUrl && normalizeUrl(record.url) === detailUrl ? 'detail_page' : 'canonical_item',
				source: 'adapter',
				confidence: 0.84,
				extracted: true
			});
		}
		if (record.registration_url) {
			roles.push({
				url: record.registration_url,
				role: 'registration',
				source: 'adapter',
				confidence: 0.84,
				extracted: true
			});
		}
	} else if (record.coil === 'funding' && record.application_url) {
		roles.push({
			url: record.application_url,
			role: 'application',
			source: 'adapter',
			confidence: 0.84,
			extracted: true
		});
		if (record.url) {
			roles.push({
				url: record.url,
				role: 'canonical_item',
				source: 'adapter',
				confidence: 0.76,
				extracted: true
			});
		}
	} else if (record.coil === 'jobs' && record.application_url) {
		roles.push({
			url: record.application_url,
			role: 'application',
			source: 'adapter',
			confidence: 0.84,
			extracted: true
		});
		if (record.url) {
			roles.push({
				url: record.url,
				role: 'canonical_item',
				source: 'adapter',
				confidence: 0.76,
				extracted: true
			});
		}
	} else if (record.coil === 'red_pages' && record.website) {
		roles.push({
			url: record.website,
			role: 'canonical_item',
			source: 'adapter',
			confidence: 0.82,
			extracted: true
		});
	} else if (record.coil === 'toolbox' && record.url) {
		roles.push({
			url: record.url,
			role: 'canonical_item',
			source: 'adapter',
			confidence: 0.82,
			extracted: true
		});
	}

	return roles;
}

function applyPreferredUrls(record: NormalizedRecord, urlRoles: UrlRoleMap): NormalizedRecord {
	const canonical = firstUrl(urlRoles.canonical_item) ?? firstUrl(urlRoles.detail_page);
	const registration = firstUrl(urlRoles.registration) ?? firstUrl(urlRoles.application);

	switch (record.coil) {
		case 'events':
			return {
				...record,
				url: canonical ?? record.url,
				registration_url: registration ?? record.registration_url
			};
		case 'funding':
			return {
				...record,
				url: canonical ?? record.url,
				application_url: firstUrl(urlRoles.application) ?? record.application_url
			};
		case 'jobs':
			return {
				...record,
				url: canonical ?? record.url,
				application_url: firstUrl(urlRoles.application) ?? record.application_url
			};
		case 'red_pages':
			return {
				...record,
				website: canonical ?? record.website,
				url: canonical ?? record.url
			};
		case 'toolbox':
			return {
				...record,
				url: canonical ?? record.url
			};
	}
}

function organizationNameForRecord(record: NormalizedRecord) {
	switch (record.coil) {
		case 'events':
		case 'jobs':
		case 'red_pages':
		case 'toolbox':
			return record.organization_name;
		case 'funding':
			return record.funder_name ?? record.organization_name;
	}
}

function firstUrl(entries: UrlEvidence[] | undefined) {
	return entries?.[0]?.url ?? null;
}

async function loadSourceRecord(sourceId: string): Promise<SourceRecord> {
	const [source] = await db.select().from(sources).where(eq(sources.id, sourceId)).limit(1);
	if (!source) throw new Error('Source not found');
	return source;
}

function getAdapterForSource(source: SourceRecord) {
	const adapter = adapterRegistry.get(source.adapterType);
	if (!adapter) {
		throw new Error(
			`No ingestion adapter is registered for ${source.adapterType ?? 'unknown source'}`
		);
	}
	if (source.coils.length === 0) throw new Error('Source must have at least one configured coil');
	if (!adapter.supportedCoils.includes(source.coils[0])) {
		throw new Error(`Adapter ${adapter.adapterType} does not support ${source.coils[0]}`);
	}

	const validation = validateSourceConfig(source);
	if (!validation.valid) {
		throw new Error(validation.errors.join(' '));
	}

	return adapter;
}

function countDedupeResults(candidates: PreviewCandidate[]): Record<DedupeResult, number> {
	const counts = emptyDedupeCounts();
	for (const candidate of candidates) {
		counts[candidate.dedupe.result] += 1;
	}
	return counts;
}

function emptyDedupeCounts(): Record<DedupeResult, number> {
	return { new: 0, duplicate: 0, update: 0, ambiguous: 0 };
}

function computeCandidateExpiry(normalizedData: NormalizedRecord): Date | null {
	switch (normalizedData.coil) {
		case 'events':
			return normalizedData.end_date
				? new Date(normalizedData.end_date)
				: new Date(normalizedData.start_date);
		case 'funding':
			return normalizedData.deadline ? new Date(normalizedData.deadline) : null;
		case 'jobs':
			return normalizedData.closing_date ? new Date(normalizedData.closing_date) : null;
		default:
			return null;
	}
}

async function updateSourceRuntimeState(
	source: SourceRecord,
	options: {
		now: Date;
		success: boolean;
		contentChanged: boolean | null;
		contentHash: string | null;
		errorCategory: string | null;
		itemsImportedDelta?: number;
	}
): Promise<void> {
	const nextFailureCount = options.success ? 0 : source.consecutiveFailureCount + 1;
	const lastCheckedAt = options.now;
	const lastSuccessfulFetchAt = options.success ? options.now : source.lastSuccessfulFetchAt;
	const lastContentChangeAt =
		options.success && options.contentChanged ? options.now : source.lastContentChangeAt;
	const healthStatus = computeHealthStatus(
		nextFailureCount,
		lastContentChangeAt ?? null,
		lastCheckedAt,
		source.fetchCadence,
		options.errorCategory
	);

	await db
		.update(sources)
		.set({
			lastCheckedAt,
			lastSuccessfulFetchAt,
			// A failed fetch has no hash; keep the last one so the next good fetch
			// of the same content is not recorded as a change.
			lastContentHash: options.contentHash ?? source.lastContentHash,
			lastContentChangeAt,
			consecutiveFailureCount: nextFailureCount,
			totalItemsImported: sql`${sources.totalItemsImported} + ${options.itemsImportedDelta ?? 0}`,
			nextCheckAt: computeNextCheckAt(source.fetchCadence, options.now),
			healthStatus
		})
		.where(eq(sources.id, source.id));
}

function collectPreviewErrors(preview: IngestionPreviewResult): string[] {
	const errors: string[] = [];
	if (preview.fetchResult.errorMessage) errors.push(preview.fetchResult.errorMessage);
	for (const error of preview.parseResult?.errors ?? []) errors.push(error.message);
	for (const error of preview.normalizeResult?.errors ?? []) errors.push(error.message);
	for (const stage of preview.stages) errors.push(...stage.errors);
	return Array.from(new Set(errors.filter(Boolean)));
}

function buildBatchErrors(
	preview: IngestionPreviewResult,
	meta: {
		trigger: string;
		triggerRunId: string | null;
		triggeredBy: string | null;
		sourceSlug: string;
	}
) {
	return [
		{
			stage: 'meta',
			trigger: meta.trigger,
			trigger_run_id: meta.triggerRunId,
			triggered_by: meta.triggeredBy,
			source_slug: meta.sourceSlug,
			recorded_at: new Date().toISOString()
		},
		...preview.stages.map((stage) => ({
			stage: stage.stage,
			status: stage.status,
			duration_ms: stage.durationMs,
			errors: stage.errors,
			warnings: stage.warnings,
			metrics: stage.metrics ?? {}
		})),
		...(preview.parseResult?.errors ?? []).map((error) => ({
			stage: 'discover',
			item_index: error.itemIndex,
			error: error.message
		})),
		...(preview.normalizeResult?.errors ?? []).map((error) => ({
			stage: 'normalize',
			item_index: error.itemIndex,
			error: error.message
		}))
	];
}

export function shouldAutoApproveCandidate(
	source: Pick<
		SourceRecord,
		'autoApprove' | 'reviewRequired' | 'autoApplyUpdates' | 'confidenceScore'
	>,
	candidate: Pick<PreviewCandidate, 'dedupe' | 'confidence' | 'qualityFlags' | 'positionalId'>,
	options: Pick<IngestionExecutionOptions, 'enableAutoApprove'>
): boolean {
	if (!options.enableAutoApprove || !source.autoApprove || source.reviewRequired) return false;
	if ((source.confidenceScore ?? 0) < 4) return false;
	if ((candidate.confidence.overall ?? 0) < 0.82) return false;
	if (
		candidate.qualityFlags.some(
			(flag) => flag.severity === 'error' || AUTO_PUBLISH_BLOCKING_FLAGS.has(flag.code)
		)
	) {
		return false;
	}
	if (candidate.dedupe.result === 'new') return true;
	// Only changes to an item this source itself published; a fuzzy or
	// cross-source match always goes to a reviewer. A row-number id can point
	// at a different listing after rows are added or reordered, so those
	// updates go to a reviewer too.
	return (
		candidate.dedupe.result === 'update' &&
		!candidate.positionalId &&
		source.autoApplyUpdates &&
		Boolean(candidate.dedupe.sourceLink)
	);
}

async function executeStage<T>(
	stages: StageDiagnostic[],
	stage: IngestionStage,
	run: () => Promise<T>,
	collect?: (result: T) => {
		status?: IngestionStageStatus;
		itemCount?: number;
		warnings?: string[];
		errors?: string[];
		metrics?: Record<string, unknown>;
		details?: Record<string, unknown>;
	}
): Promise<T> {
	const startedAt = new Date();
	try {
		const result = await run();
		const details = collect?.(result) ?? {};
		stages.push({
			stage,
			status: details.status ?? (details.errors?.length ? 'partial' : 'success'),
			startedAt: startedAt.toISOString(),
			completedAt: new Date().toISOString(),
			durationMs: Date.now() - startedAt.getTime(),
			itemCount: details.itemCount,
			warnings: details.warnings ?? [],
			errors: details.errors ?? [],
			metrics: details.metrics ?? {},
			details: details.details ?? {}
		});
		return result;
	} catch (error) {
		stages.push({
			stage,
			status: 'failure',
			startedAt: startedAt.toISOString(),
			completedAt: new Date().toISOString(),
			durationMs: Date.now() - startedAt.getTime(),
			warnings: [],
			errors: [error instanceof Error ? error.message : 'Unknown stage failure'],
			metrics: {},
			details: {}
		});
		throw error;
	}
}

function buildSyntheticStage(
	stage: IngestionStage,
	input: {
		status?: IngestionStageStatus;
		itemCount?: number;
		warnings?: string[];
		errors?: string[];
		metrics?: Record<string, unknown>;
		details?: Record<string, unknown>;
	}
): StageDiagnostic {
	const now = new Date().toISOString();
	return {
		stage,
		status: input.status ?? (input.errors?.length ? 'partial' : 'success'),
		startedAt: now,
		completedAt: now,
		durationMs: 0,
		itemCount: input.itemCount,
		warnings: input.warnings ?? [],
		errors: input.errors ?? [],
		metrics: input.metrics ?? {},
		details: input.details ?? {}
	};
}

function buildRunMetrics(preview: IngestionPreviewResult) {
	const totalCandidates = preview.candidates.length || 1;
	const missingImageCount = preview.candidates.filter((candidate) =>
		candidate.qualityFlags.some((flag) => flag.code === 'missing_image')
	).length;
	const lowConfidenceCount = preview.candidates.filter(
		(candidate) => (candidate.confidence.overall ?? 1) < 0.75
	).length;
	const enrichmentFailureCount = preview.candidates.filter(
		(candidate) => candidate.diagnostics.detailEnrichmentFailed === true
	).length;
	const aiConflictCount = preview.candidates.filter(
		(candidate) => (candidate.extractedFacts.conflicts?.length ?? 0) > 0
	).length;

	return {
		missingImageRate: missingImageCount / totalCandidates,
		lowConfidenceRate: lowConfidenceCount / totalCandidates,
		detailEnrichmentFailureRate: enrichmentFailureCount / totalCandidates,
		aiConflictRate: aiConflictCount / totalCandidates,
		duplicateRate: preview.dedupeCounts.duplicate / totalCandidates,
		ambiguousRate: preview.dedupeCounts.ambiguous / totalCandidates
	};
}

function readStringArray(value: unknown) {
	if (Array.isArray(value)) {
		return value.filter(
			(entry): entry is string => typeof entry === 'string' && entry.trim().length > 0
		);
	}
	return [];
}

function emptyAiExtractedFacts(): AiExtractedFacts {
	return {
		offers: [],
		people: [],
		locationParts: null,
		fieldSuggestions: [],
		conflicts: [],
		notes: [],
		model: null
	};
}
