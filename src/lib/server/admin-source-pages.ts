import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { publishingFlagsFor } from '$lib/admin/source-publishing';
import { fail } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { importedCandidates, sourceFetchLog } from '$lib/server/db/schema';
import { INGESTION_UNAVAILABLE, ingestion } from '$lib/server/ingestion/client';
import { SourceBusyError } from '$lib/server/ingestion/busy';
import { getRecentSourceRuns, getStagesByRun } from '$lib/server/ingestion/source-runs';
import { getRecentCandidatesForSource } from '$lib/server/import-candidates';
import { getFetchLogsForSource } from '$lib/server/source-fetch-log';
import { savedElsewhere } from '$lib/server/edit-revision';
import {
	getSourceById,
	getSourcesForAdmin,
	optionalSafeSourceUrl,
	updateSource
} from '$lib/server/sources';
import { normalizePublicHttpUrl } from '$lib/server/url-safety';
import { importEntry } from '$lib/server/review-entries';
import {
	byUrgency,
	problemFix,
	problemStep,
	problemText,
	sourceChecks,
	sourceState
} from '$lib/admin/source-state';
import { siteTimeToDate } from '$lib/utils/deadline';

const addressNames: Record<string, string> = {
	Source: 'web address',
	Homepage: 'home page',
	Fetch: 'feed address'
};
/** Tell staff which field to fix, without the wording of the check that caught it. */
export function sourceFormError(error: unknown) {
	const message = error instanceof Error ? error.message : '';
	const field = addressNames[/^(\w+) URL must be/.exec(message)?.[1] ?? ''];
	if (field) return `Enter the full ${field}, starting with https://`;
	if (error instanceof SyntaxError)
		return 'One of the settings under Technical details is not valid JSON';
	const cause = error instanceof Error ? (error.cause as { constraint_name?: string }) : null;
	if (cause?.constraint_name === 'sources_source_url_active_unique')
		return 'Another source already uses this web address';
	if (cause?.constraint_name === 'sources_fetch_url_active_unique')
		return 'Another source already uses this feed address';
	console.error('[admin/sources] could not save the source', error);
	return 'The source could not be saved. Check the settings and try again.';
}

function parseJsonField(value: FormDataEntryValue | null, fallback: object | Array<unknown>) {
	const raw = (value as string | null)?.trim();
	if (!raw) return fallback;
	return JSON.parse(raw);
}

function parseNullableString(value: FormDataEntryValue | null) {
	const raw = (value as string | null)?.trim();
	return raw ? raw : null;
}

/** A time typed into the source form is Pacific time, like every other staff form. */
function parseNullableDate(value: FormDataEntryValue | null) {
	const raw = (value as string | null)?.trim();
	if (!raw) return null;
	const date = siteTimeToDate(raw);
	return Number.isNaN(date.getTime()) ? null : date;
}

/** Ignores the final slash, which saving an address drops. */
const sameAddress = (a: FormDataEntryValue | null, b: string) =>
	(normalizePublicHttpUrl(String(a ?? '')) ?? a) === (normalizePublicHttpUrl(b) ?? b);

/**
 * The Feed address box shows the address that checks read. For some sources that one is in the
 * reader settings, so a change goes there, and to the separate field only if that was a copy.
 */
function feedAddress(fd: FormData, sourceUrl: string) {
	const adapterConfig = parseJsonField(fd.get('adapterConfig'), {});
	const typed = parseNullableString(fd.get('fetchUrl'));
	const reader = fd.get('loadedReaderAddress')?.toString();
	const website = fd.get('loadedSourceUrl');
	// A feed address that was only a copy of the website follows it.
	const next = typed && sourceUrl !== website && sameAddress(website, typed) ? sourceUrl : typed;
	if (!reader) return { adapterConfig, fetchUrl: next };
	if (next === reader) return { adapterConfig };
	optionalSafeSourceUrl(next, 'Fetch URL');
	return {
		// An empty box leaves the address out of the settings.
		adapterConfig: { ...adapterConfig, fetchUrl: next ?? undefined },
		...(sameAddress(fd.get('loadedFetchUrl'), reader) ? { fetchUrl: next } : {})
	};
}

/** True when the form carries the value it was loaded with and staff did not change it. */
function unchangedSinceLoad(fd: FormData, name: string) {
	const loaded = fd.get('loaded' + name[0].toUpperCase() + name.slice(1));
	return loaded !== null && loaded === fd.get(name);
}

function parseTagsFromTextarea(value: FormDataEntryValue | null) {
	const raw = (value as string | null)?.trim();
	if (!raw) return null;
	return raw
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line) => {
			const [tagKey, ...rest] = line.split('=');
			return {
				tagKey: tagKey.trim(),
				tagValue: rest.join('=').trim()
			};
		})
		.filter((tag) => tag.tagKey.length > 0);
}

const waiting = inArray(importedCandidates.status, ['pending_review', 'needs_info']);

/** Every matching source with its one state, problems first. */
export async function listSources(filters: Parameters<typeof getSourcesForAdmin>[0] = {}) {
	const [{ items }, waitingCounts, failures] = await Promise.all([
		// The state is worked out from five columns, so sorting and paging happen after loading.
		getSourcesForAdmin({ ...filters, limit: 5000 }),
		db
			.select({ sourceId: importedCandidates.sourceId, count: sql<number>`count(*)::int` })
			.from(importedCandidates)
			.where(waiting)
			.groupBy(importedCandidates.sourceId),
		db
			.selectDistinctOn([sourceFetchLog.sourceId], {
				sourceId: sourceFetchLog.sourceId,
				category: sourceFetchLog.errorCategory
			})
			.from(sourceFetchLog)
			.where(inArray(sourceFetchLog.status, ['failure', 'timeout', 'partial']))
			.orderBy(sourceFetchLog.sourceId, desc(sourceFetchLog.attemptedAt))
	]);
	const waitingFor = new Map(waitingCounts.map((row) => [row.sourceId, row.count]));
	const failureOf = new Map(failures.map((row) => [row.sourceId, row.category]));
	return items
		.map((source) => ({
			id: source.id,
			name: source.name,
			coils: source.coils,
			lastCheckedAt: source.lastCheckedAt,
			state: sourceState(source),
			problem: problemText(source, failureOf.get(source.id)),
			step: problemStep(source, failureOf.get(source.id)),
			waiting: waitingFor.get(source.id) ?? 0
		}))
		.sort(byUrgency);
}

export async function loadSourceOpsDetail(sourceId: string) {
	const detail = await getSourceById(sourceId);
	if (!detail) return null;
	const { source } = detail;

	const [fetchLogs, candidates, runs, [waitingHere]] = await Promise.all([
		getFetchLogsForSource(sourceId, 10),
		getRecentCandidatesForSource(sourceId, 10),
		getRecentSourceRuns(sourceId, 10).then(async (rows) => {
			const stages = await getStagesByRun(rows.map((run) => run.id));
			return rows.map((run) => ({ ...run, stages: stages.get(run.id) ?? [] }));
		}),
		db
			.select({ count: sql<number>`count(*)::int` })
			.from(importedCandidates)
			.where(and(eq(importedCandidates.sourceId, sourceId), waiting))
	]);

	// Config checks run in the ingestion Worker; the page still loads while it is down.
	const validation = await Promise.resolve()
		.then(() => ingestion().validateSources([source]))
		.then(([result]) => result ?? null)
		.catch((error: unknown) => {
			console.error('[admin/sources/detail] could not validate source config', error);
			return null;
		});

	const lastFailure = fetchLogs.find((log) => log.errorCategory)?.errorCategory;
	return {
		source,
		tags: detail.tags,
		state: sourceState(source),
		problem: problemText(source, lastFailure),
		step: problemStep(source, lastFailure),
		fix: problemFix(source, lastFailure),
		waiting: waitingHere.count,
		checks: sourceChecks(runs, fetchLogs, source.coils),
		finds: candidates.map((candidate) =>
			importEntry({ ...candidate, sourceName: '', sourceSlug: '' })
		),
		validation,
		ingestionUnavailable: validation ? null : INGESTION_UNAVAILABLE
	};
}

const defaultSourceDetailDeps = (): SourceDetailActionDeps => ({
	getSourceById,
	updateSource,
	previewSource: (id) => ingestion().previewSource(id),
	ingestSource: async (id, options) => {
		const result = await ingestion().importSource(id, options.triggeredBy);
		if (!result) throw new SourceBusyError();
		return result;
	},
	runSourceNow: (id, _trigger, options) => ingestion().retrySource(id, options.triggeredBy)
});

type SourceDetailActionDeps = {
	getSourceById: typeof getSourceById;
	updateSource: typeof updateSource;
	previewSource: typeof import('./ingestion/pipeline').previewSource;
	ingestSource: (
		id: string,
		options: { triggeredBy: string | null }
	) => ReturnType<typeof import('./ingestion/pipeline').ingestSource>;
	runSourceNow: (
		id: string,
		trigger: string,
		options: { triggeredBy: string | null }
	) => ReturnType<typeof import('./ingestion/scheduler').runSourceNow>;
};

export function _createSourceConfigActions(
	deps: SourceDetailActionDeps = defaultSourceDetailDeps()
) {
	return {
		updateSource: async ({ params, request }: { params: { id: string }; request: Request }) => {
			const fd = await request.formData();
			const name = (fd.get('name') as string)?.trim();
			const sourceUrl = (fd.get('sourceUrl') as string)?.trim();

			if (!name) return fail(400, { error: 'Name is required' });
			if (!sourceUrl) return fail(400, { error: 'Web address is required' });

			try {
				const saved = await deps.updateSource(params.id, {
					loadedSettings: fd.get('loadedSettings')?.toString() ?? '',
					name,
					description: parseNullableString(fd.get('description')),
					sourceUrl,
					homepageUrl: parseNullableString(fd.get('homepageUrl')),
					coils: fd.getAll('coils') as string[] as Array<
						'events' | 'funding' | 'jobs' | 'red_pages' | 'toolbox'
					>,
					ingestionMethod: ((fd.get('ingestionMethod') as string) || 'manual_only') as
						| 'manual_only'
						| 'manual_with_reminder'
						| 'rss_import'
						| 'ical_import'
						| 'api_import'
						| 'html_scrape'
						| 'directory_sync'
						| 'document_extraction'
						| 'newsletter_triage'
						| 'hybrid',
					sourceCategory: parseNullableString(fd.get('sourceCategory')) as
						| null
						| 'government_federal'
						| 'government_state'
						| 'government_tribal'
						| 'nonprofit'
						| 'foundation'
						| 'aggregator'
						| 'news_media'
						| 'academic'
						| 'professional_association'
						| 'private_business'
						| 'community',
					adapterType: parseNullableString(fd.get('adapterType')),
					fetchCadence: ((fd.get('fetchCadence') as string) || 'manual') as
						| 'hourly'
						| 'every_6h'
						| 'daily'
						| 'weekly'
						| 'biweekly'
						| 'monthly'
						| 'manual',
					...feedAddress(fd, sourceUrl),
					// A field staff left as the form loaded it is not written, so a save
					// cannot undo what a run set after the form was opened.
					status: unchangedSinceLoad(fd, 'status')
						? undefined
						: (((fd.get('status') as string) || 'discovered') as
								| 'discovered'
								| 'configuring'
								| 'active'
								| 'paused'
								| 'deprecated'
								| 'disabled'
								| 'manual_only'),
					healthStatus: unchangedSinceLoad(fd, 'healthStatus')
						? undefined
						: (((fd.get('healthStatus') as string) || 'unknown') as
								| 'healthy'
								| 'degraded'
								| 'unhealthy'
								| 'stale'
								| 'broken'
								| 'auth_required'
								| 'unknown'),
					enabled:
						fd.get('loadedEnabled') === String(fd.has('enabled')) ? undefined : fd.has('enabled'),
					// A blank field leaves the stored time: clearing it would stop scheduled checks.
					nextCheckAt: parseNullableDate(fd.get('nextCheckAt')) ?? undefined,
					stewardNotes: parseNullableString(fd.get('stewardNotes')),
					ownerUserId: parseNullableString(fd.get('ownerUserId')),
					...publishingFlagsFor(fd.get('publishing')),
					quarantined: fd.has('quarantined'),
					quarantineReason: parseNullableString(fd.get('quarantineReason')),
					adapterVersion: parseNullableString(fd.get('adapterVersion')),
					confidenceScore: parseNullableString(fd.get('confidenceScore'))
						? Number(fd.get('confidenceScore'))
						: null,
					dedupeStrategies: fd.getAll('dedupeStrategies') as string[] as Array<
						'url_match' | 'title_fuzzy' | 'composite_key' | 'content_hash' | 'external_id'
					>,
					// The form has no fields for these, so only a posted value changes them.
					...(fd.has('deprecatedAt')
						? { deprecatedAt: parseNullableDate(fd.get('deprecatedAt')) }
						: {}),
					...(fd.has('qaNotes') ? { qaNotes: parseJsonField(fd.get('qaNotes'), []) } : {}),
					tags:
						parseTagsFromTextarea(fd.get('tagsText')) ??
						(fd.getAll('tagKey') as string[]).map((tagKey, index) => ({
							tagKey,
							tagValue: ((fd.getAll('tagValue') as string[])[index] ?? '').trim()
						}))
				});
				if (!saved) return fail(409, { error: savedElsewhere });
			} catch (err) {
				return fail(400, { error: sourceFormError(err) });
			}

			return { success: true };
		},
		/** Turn checks on, whatever had stopped them. A hold stays until someone removes it. */
		resumeSource: async ({ params }: { params: { id: string } }) => {
			const current = await deps.getSourceById(params.id);
			await deps.updateSource(params.id, {
				// "Only when staff check it" would leave the switch on and nothing checked.
				...(current?.source.fetchCadence === 'manual' ? { fetchCadence: 'daily' as const } : {}),
				status: 'active',
				enabled: true,
				deprecatedAt: null,
				pausedAt: null,
				pauseReason: null
			});
			return { success: true };
		},
		quarantineSource: async ({ params, request }: { params: { id: string }; request: Request }) => {
			const fd = await request.formData();
			await deps.updateSource(params.id, {
				quarantined: true,
				quarantineReason:
					parseNullableString(fd.get('quarantineReason')) ?? 'Quarantined by operator'
			});
			return { success: true };
		},
		unquarantineSource: async ({ params }: { params: { id: string } }) => {
			await deps.updateSource(params.id, {
				quarantined: false,
				quarantineReason: null
			});
			return { success: true };
		},
		disableSource: async ({ params }: { params: { id: string } }) => {
			await deps.updateSource(params.id, {
				status: 'disabled',
				enabled: false
			});
			return { success: true };
		},
		deprecateSource: async ({ params }: { params: { id: string } }) => {
			await deps.updateSource(params.id, {
				status: 'deprecated',
				deprecatedAt: new Date(),
				enabled: false
			});
			return { success: true };
		}
	};
}

/** A thrown error means the ingestion Worker is paused, unbound or failing: say so, not the raw error. */
function ingestionFailure(error: unknown) {
	console.error('[admin/sources] ingestion Worker call failed', error);
	return fail(503, { error: INGESTION_UNAVAILABLE });
}

export function _createSourceRunActions(deps: SourceDetailActionDeps = defaultSourceDetailDeps()) {
	return {
		testSource: async ({ params }: { params: { id: string } }) => {
			try {
				const preview = await deps.previewSource(params.id);
				return {
					success: true,
					previewMode: 'test',
					preview
				};
			} catch (err) {
				return ingestionFailure(err);
			}
		},
		runImport: async ({ params, locals }: { params: { id: string }; locals?: App.Locals }) => {
			try {
				const result = await deps.ingestSource(params.id, {
					triggeredBy: locals?.user?.id ?? null
				});
				if (!result.success)
					return fail(400, { error: result.errors[0] ?? 'Source import failed' });
				return {
					success: true,
					previewMode: 'import',
					importResult: result
				};
			} catch (err) {
				if (err instanceof SourceBusyError) return fail(409, { error: err.message });
				return ingestionFailure(err);
			}
		},
		retrySource: async ({ params, locals }: { params: { id: string }; locals: App.Locals }) => {
			try {
				const runResult = await deps.runSourceNow(params.id, 'admin_retry', {
					triggeredBy: locals.user?.id ?? null
				});
				if (!runResult.success)
					return fail(400, { error: runResult.error ?? 'Source run failed', runResult });
				return {
					success: true,
					runResult
				};
			} catch (err) {
				return ingestionFailure(err);
			}
		}
	};
}

export function _createSourceDetailActions(
	deps: SourceDetailActionDeps = defaultSourceDetailDeps()
) {
	return {
		..._createSourceConfigActions(deps),
		..._createSourceRunActions(deps)
	};
}
