import type {
	CoilKey,
	EventItem,
	FundingItem,
	JobItem,
	RedPagesItem,
	ToolboxItem
} from '$lib/data/kb';
import { coilLabels } from '$lib/data/kb';
import { searchContent } from './search-postgres';
import { getOrganizations } from '$lib/server/organizations';
import { getSourcesForAdmin } from '$lib/server/sources';
import { getVenues } from '$lib/server/venues';
import {
	PUBLIC_SEARCH_SCOPES,
	SEARCH_SCOPE_LABELS,
	type SearchExperience,
	type SearchFacetBucket,
	type SearchFacetGroup,
	type SearchFilters,
	type SearchIndexScope,
	type SearchPagination,
	type SearchRequest,
	type SearchResultAction,
	type SearchResultIcon,
	type SearchResponse,
	type SearchResult,
	type SearchScope,
	type SearchSort,
	type SearchSurface
} from '$lib/server/search-contracts';
import { formatDisplayValue } from '$lib/utils/display.js';
import { formatToolboxLabel } from '$lib/toolbox/presentation';
import { formatEventDateShort, excerptText } from '$lib/utils/format';
import { isDeadlinePast } from '$lib/utils/deadline';

// PostgreSQL rejects text that holds a NUL byte, so one in the address would fail the whole search.
const withoutNul = (value: string) => value.replaceAll('\0', '');

function normalizeQuery(value: string | null | undefined): string {
	return withoutNul(value ?? '')
		.trim()
		.replace(/\s+/g, ' ');
}

function normalizeDateInput(value: string | null | undefined): string | undefined {
	const raw = (value ?? '').trim();
	if (!raw) return undefined;
	const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
	if (!match) return undefined;
	const date = new Date(match[0]);
	return Number.isFinite(date.getTime()) &&
		date.toISOString().startsWith(match[0]) &&
		match[1] !== '0000'
		? match[0]
		: undefined;
}

function clampPage(value: string | null | undefined): number {
	return Math.min(1_000_000, Math.max(1, Number.parseInt(value ?? '1', 10) || 1));
}

function clampLimit(value: string | null | undefined, fallback: number): number {
	return Math.min(24, Math.max(1, Number.parseInt(value ?? String(fallback), 10) || fallback));
}

function parseSort(
	value: string | null | undefined,
	fallback: SearchSort = 'relevance'
): SearchSort {
	return value === 'recent' || value === 'title' || value === 'date' ? value : fallback;
}

function parseScope(value: string | null | undefined, fallback: SearchScope = 'all'): SearchScope {
	if (
		value === 'events' ||
		value === 'funding' ||
		value === 'redpages' ||
		value === 'jobs' ||
		value === 'toolbox' ||
		value === 'organizations' ||
		value === 'venues' ||
		value === 'sources'
	) {
		return value;
	}
	return fallback;
}

const FILTER_KEYS = [
	'region',
	'type',
	'status',
	'sector',
	'level',
	'workArrangement',
	'mediaType',
	'category',
	'serviceType',
	'tribalAffiliation',
	'eligibilityType',
	'indigenousPriority',
	'fundingType',
	'cost',
	'subsection'
] as const satisfies (keyof SearchFilters)[];

function parseFilters(params: URLSearchParams): SearchFilters {
	return Object.fromEntries(
		FILTER_KEYS.map((key) => [key, params.getAll(key).map(withoutNul).filter(Boolean)])
	) as SearchFilters;
}

/**
 * Surfaces a URL may request. 'admin' is deliberately absent: callers that
 * serve admins must verify the user and set the surface themselves.
 */
function parsePublicSurface(value: string | null | undefined): SearchSurface | undefined {
	return value === 'autocomplete' || value === 'global' || value === 'browse' ? value : undefined;
}

function isPublicSearchScope(scope: SearchScope): boolean {
	return scope === 'all' || (PUBLIC_SEARCH_SCOPES as readonly string[]).includes(scope);
}

/**
 * Organizations, venues and sources are admin-only scopes. Any non-admin
 * request for them falls back to the public scopes so a crafted URL cannot
 * read source configuration or unpublished entity records.
 */
export function restrictSearchRequestToSurface(request: SearchRequest): SearchRequest {
	if (request.surface === 'admin' || isPublicSearchScope(request.scope)) return request;
	return { ...request, scope: 'all' };
}

export function parseSearchRequestFromUrl(
	url: URL,
	defaults?: Partial<Pick<SearchRequest, 'surface' | 'scope' | 'limit' | 'sort'>>
): SearchRequest {
	return {
		q: normalizeQuery(url.searchParams.get('q')).slice(0, 256),
		surface: defaults?.surface ?? parsePublicSurface(url.searchParams.get('surface')) ?? 'global',
		scope: parseScope(
			url.searchParams.get('scope') ?? url.searchParams.get('coil'),
			defaults?.scope ?? 'all'
		),
		page: clampPage(url.searchParams.get('page')),
		limit: clampLimit(url.searchParams.get('limit'), defaults?.limit ?? 12),
		sort: parseSort(url.searchParams.get('sort'), defaults?.sort ?? 'relevance'),
		dateFrom: normalizeDateInput(url.searchParams.get('from')),
		dateTo: normalizeDateInput(url.searchParams.get('to')),
		filters: parseFilters(url.searchParams)
	};
}

function compactMeta(values: Array<string | undefined | null>, fallback?: string): string {
	const parts = values.map((value) => value?.trim()).filter(Boolean) as string[];
	return parts.join(', ') || fallback || '';
}

function scopeIcon(scope: SearchIndexScope): SearchResultIcon {
	switch (scope) {
		case 'events':
			return 'calendar';
		case 'funding':
			return 'funding';
		case 'redpages':
			return 'business';
		case 'jobs':
			return 'job';
		case 'toolbox':
			return 'resource';
		case 'organizations':
			return 'organization';
		case 'venues':
			return 'venue';
		case 'sources':
			return 'source';
	}
}

function destinationLabel(scope: SearchIndexScope): string {
	switch (scope) {
		case 'organizations':
		case 'venues':
		case 'sources':
			return 'Admin details';
		default:
			return 'Open result';
	}
}

function actionForScope(scope: SearchIndexScope, href: string): SearchResultAction {
	if (scope === 'sources') {
		return { id: 'review', label: 'Review source', href, intent: 'navigate' };
	}
	if (scope === 'organizations' || scope === 'venues') {
		return { id: 'manage', label: 'Manage record', href, intent: 'navigate' };
	}
	return {
		id:
			scope === 'events' ||
			scope === 'funding' ||
			scope === 'jobs' ||
			scope === 'redpages' ||
			scope === 'toolbox'
				? 'open'
				: 'edit',
		label: 'Open result',
		href,
		intent: 'navigate'
	};
}

function presentResult(base: Omit<SearchResult, 'presentation'>): SearchResult {
	return {
		...base,
		presentation: {
			badge: SEARCH_SCOPE_LABELS[base.scope],
			subtitle: compactMeta(base.meta, SEARCH_SCOPE_LABELS[base.scope]),
			icon: scopeIcon(base.scope),
			destinationLabel: destinationLabel(base.scope),
			intent:
				base.scope === 'sources'
					? 'review'
					: base.scope === 'organizations' || base.scope === 'venues'
						? 'manage'
						: 'open',
			actions: [actionForScope(base.scope, base.href)]
		}
	};
}

function adminContentHref(scope: CoilKey, id: string): string {
	switch (scope) {
		case 'events':
			return `/admin/events/${id}`;
		case 'funding':
			return `/admin/funding/${id}`;
		case 'redpages':
			return `/admin/red-pages/${id}`;
		case 'jobs':
			return `/admin/jobs/${id}`;
		case 'toolbox':
			return `/admin/toolbox/${id}`;
	}
}

function adaptResultForSurface(full: SearchResult, surface: SearchSurface): SearchResult {
	// Only the section pages show more of a listing than its search result.
	const result = surface === 'browse' ? full : { ...full, fields: undefined };
	if (surface === 'autocomplete') return { ...result, summary: result.summary?.slice(0, 240) };

	if (
		surface !== 'admin' ||
		(result.scope !== 'events' &&
			result.scope !== 'funding' &&
			result.scope !== 'redpages' &&
			result.scope !== 'jobs' &&
			result.scope !== 'toolbox')
	) {
		return result;
	}

	const href = adminContentHref(result.scope, result.id);
	return {
		...result,
		href,
		presentation: {
			...result.presentation,
			destinationLabel: 'Admin edit',
			intent: 'edit',
			actions: [{ id: 'edit', label: 'Edit record', href, intent: 'navigate' }]
		}
	};
}

function buildExperience(request: SearchRequest): SearchExperience {
	return {
		degraded: false,
		canUseFastResults: true,
		canUseAdvancedFilters: request.scope !== 'all',
		canUseFacets: request.scope !== 'all'
	};
}

function buildPagination(page: number, limit: number, total: number): SearchPagination {
	return {
		page,
		limit,
		total,
		totalPages: Math.max(1, Math.ceil(total / limit))
	};
}

function buildSuggestions(request: SearchRequest): SearchResponse['suggestions'] {
	if (request.q.length < 2) {
		return PUBLIC_SEARCH_SCOPES.map((scope) => ({
			label: `Browse ${coilLabels[scope]}`,
			href: `/${scope === 'redpages' ? 'red-pages' : scope}`,
			kind: 'scope' as const
		}));
	}

	return request.scope === 'all'
		? PUBLIC_SEARCH_SCOPES.map((scope) => ({
				label: `Search ${coilLabels[scope]} for “${request.q}”`,
				href: `/search?q=${encodeURIComponent(request.q)}&coil=${scope}`,
				kind: 'scope' as const
			}))
		: [
				{
					label: `Search all sections for “${request.q}”`,
					href: `/search?q=${encodeURIComponent(request.q)}`,
					kind: 'scope'
				}
			];
}

function facetGroup(
	key: keyof SearchFilters,
	label: string,
	distribution: Record<string, number> | undefined,
	activeValues: string[] | undefined,
	fieldKey?: string
): SearchFacetGroup {
	const activeSet = new Set(activeValues ?? []);
	const buckets: SearchFacetBucket[] = Object.entries(distribution ?? {})
		.filter(([value]) => value)
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.map(([value, count]) => ({
			value,
			label:
				fieldKey === 'mediaType'
					? (formatToolboxLabel(value) ?? value)
					: formatDisplayValue(value, fieldKey ? { key: fieldKey } : {}),
			count,
			active: activeSet.has(value)
		}));
	return { key, label, multi: true, buckets };
}

const contentScopeConfigs = {
	events: {
		label: coilLabels.events,
		facets: [
			{ key: 'region', label: 'Region', field: 'region' },
			{ key: 'type', label: 'Type', field: 'type' },
			{ key: 'cost', label: 'Cost', field: 'cost' }
		],

		toResult: (item: EventItem): SearchResult => {
			const dateLabel = item.startDate
				? formatEventDateShort(item.startDate, item.endDate, true)
				: null;
			return presentResult({
				id: item.id,
				slug: item.slug,
				title: item.title,
				summary: item.description ? excerptText(item.description) : undefined,
				scope: 'events',
				coil: 'events',
				kind: 'content',
				href: `/events/${item.slug ?? item.id}`,
				meta: [
					dateLabel,
					item.soldOut ? 'Sold out' : null,
					item.type && formatDisplayValue(item.type, { key: 'type' }),
					item.location,
					item.region
				].filter(Boolean) as string[],
				imageUrl: item.imageUrl,
				fields: item as unknown
			});
		}
	},
	funding: {
		label: coilLabels.funding,
		facets: [
			{ key: 'type', label: 'Type', field: 'fundingType' },
			{ key: 'status', label: 'Status', field: 'applicationStatus' },
			{ key: 'eligibilityType', label: 'Who can apply', field: 'eligibilityType' }
		],

		toResult: (item: FundingItem): SearchResult => {
			const deadlineLabel =
				item.deadline && !isDeadlinePast(item.deadline)
					? `Closes ${formatDisplayValue(item.deadline, { key: 'deadline' })}`
					: null;
			return presentResult({
				id: item.id,
				slug: item.slug,
				title: item.title,
				summary: item.description ? excerptText(item.description) : undefined,
				scope: 'funding',
				coil: 'funding',
				kind: 'content',
				href: `/funding/${item.slug ?? item.id}`,
				meta: [
					deadlineLabel,
					item.funderName,
					item.applicationStatus &&
						formatDisplayValue(item.applicationStatus, { key: 'applicationStatus' }),
					item.region
				].filter(Boolean) as string[],
				imageUrl: item.imageUrl,
				fields: item as unknown
			});
		}
	},
	redpages: {
		label: coilLabels.redpages,
		facets: [
			{ key: 'serviceType', label: 'Service Type', field: 'serviceType' },
			{ key: 'region', label: 'Region', field: 'region' }
		],

		toResult: (item: RedPagesItem): SearchResult =>
			presentResult({
				id: item.id,
				slug: item.slug,
				title: item.title,
				summary: item.description ? excerptText(item.description) : undefined,
				scope: 'redpages',
				coil: 'redpages',
				kind: 'content',
				href: `/red-pages/${item.slug ?? item.id}`,
				meta: [item.tribalAffiliation, item.serviceType, item.region].filter(Boolean) as string[],
				imageUrl: item.imageUrl,
				fields: item as unknown
			})
	},
	jobs: {
		label: coilLabels.jobs,
		facets: [
			{ key: 'type', label: 'Job Type', field: 'jobType' },
			{ key: 'sector', label: 'Sector', field: 'sector' },
			{ key: 'level', label: 'Level', field: 'seniority' },
			{ key: 'workArrangement', label: 'Work Arrangement', field: 'workArrangement' },
			{ key: 'indigenousPriority', label: 'Indigenous priority', field: 'indigenousPriority' }
		],

		toResult: (item: JobItem): SearchResult =>
			presentResult({
				id: item.id,
				slug: item.slug,
				title: item.title,
				summary: item.description ? excerptText(item.description) : undefined,
				scope: 'jobs',
				coil: 'jobs',
				kind: 'content',
				href: `/jobs/${item.slug ?? item.id}`,
				meta: [
					item.employerName,
					item.location,
					item.workArrangement &&
						formatDisplayValue(item.workArrangement, { key: 'workArrangement' })
				].filter(Boolean) as string[],
				imageUrl: item.imageUrl,
				fields: item as unknown
			})
	},
	toolbox: {
		label: coilLabels.toolbox,
		facets: [
			{ key: 'mediaType', label: 'Media Type', field: 'mediaType' },
			{ key: 'category', label: 'Category', field: 'category' }
		],

		toResult: (item: ToolboxItem): SearchResult =>
			presentResult({
				id: item.id,
				slug: item.slug,
				title: item.title,
				summary: item.description
					? excerptText(item.description)
					: item.body
						? excerptText(item.body)
						: undefined,
				scope: 'toolbox',
				coil: 'toolbox',
				kind: 'content',
				href: `/toolbox/${item.slug ?? item.id}`,
				meta: [
					formatToolboxLabel(item.mediaType),
					formatToolboxLabel(item.category),
					item.sourceName
				].filter(Boolean) as string[],
				imageUrl: item.imageUrl,
				fields: item as unknown
			})
	}
} as const;

async function runSingleScopeBrowseSearch(scope: CoilKey, request: SearchRequest) {
	const config = contentScopeConfigs[scope];
	const search = await searchContent(scope, request, contentScopeConfigs);
	const { total, counts } = search;
	// Every surface, grouped or single-scope, gets the same field allowlist.
	const results = search.results.map((result) => adaptResultForSurface(result, request.surface));
	const facets = config.facets.map((facet) =>
		facetGroup(facet.key, facet.label, counts[facet.key], request.filters[facet.key], facet.field)
	);
	return {
		pagination: buildPagination(request.page, request.limit, total),
		facets,
		results,
		groups: [{ key: scope, label: config.label, total, results }],
		best: search.best
	};
}

async function runGroupedScopeSearch(
	request: SearchRequest,
	scopes: SearchIndexScope[]
): Promise<Pick<SearchResponse, 'pagination' | 'facets' | 'results' | 'groups'>> {
	const scopeGroups = await Promise.all(
		scopes.map(async (scope) => {
			if (scope === 'organizations') {
				const result = await getOrganizations({ search: request.q, limit: request.limit });
				return {
					key: scope,
					label: SEARCH_SCOPE_LABELS[scope],
					total: result.total,
					results: result.orgs.map((org) =>
						presentResult({
							id: org.id,
							title: org.name,
							summary: org.description ? excerptText(org.description) : undefined,
							scope,
							kind: 'organization' as const,
							href: `/admin/organizations/${org.id}`,
							meta: [org.region, org.website].filter(Boolean) as string[]
						})
					)
				};
			}
			if (scope === 'venues') {
				const result = await getVenues({ search: request.q, limit: request.limit });
				return {
					key: scope,
					label: SEARCH_SCOPE_LABELS[scope],
					total: result.total,
					results: result.venues.map((venue) =>
						presentResult({
							id: venue.id,
							title: venue.name,
							summary: [venue.address, venue.city, venue.state].filter(Boolean).join(', '),
							scope,
							kind: 'venue' as const,
							href: `/admin/venues/${venue.id}`,
							meta: [[venue.city, venue.state].filter(Boolean).join(', ')].filter(Boolean)
						})
					)
				};
			}
			if (scope === 'sources') {
				const result = await getSourcesForAdmin({
					search: request.q,
					limit: request.limit,
					sort: 'name',
					order: 'asc'
				});
				return {
					key: scope,
					label: SEARCH_SCOPE_LABELS[scope],
					total: result.total,
					results: result.items.map((source) =>
						presentResult({
							id: source.id,
							title: source.name,
							summary: source.sourceUrl ?? source.fetchUrl ?? source.homepageUrl ?? undefined,
							scope,
							kind: 'source' as const,
							href: `/admin/sources/${source.id}`,
							meta: [source.healthStatus, source.status].filter(Boolean) as string[]
						})
					)
				};
			}

			const contentSearch = await runSingleScopeBrowseSearch(scope, {
				...request,
				page: 1
			});
			return {
				key: scope,
				label: SEARCH_SCOPE_LABELS[scope],
				total: contentSearch.pagination.total,
				results: contentSearch.results.slice(0, request.limit),
				best: contentSearch.best
			};
		})
	);

	const found = scopeGroups.filter((group) => group.results.length > 0);
	// The section holding the best match leads; ties keep the usual section order.
	const rankOf = (group: (typeof found)[number]) => ('best' in group ? (group.best ?? 99) : 99);
	const groups = [...found]
		.sort((a, b) => rankOf(a) - rankOf(b))
		.map(({ key, label, total, results }) => ({ key, label, total, results }));
	return {
		pagination: buildPagination(
			1,
			request.limit,
			groups.reduce((sum, group) => sum + group.total, 0)
		),
		facets:
			request.scope === 'all'
				? [
						{
							// Scope tabs on /search handle this, so the key must not collide with a filter.
							key: 'scope',
							label: 'Content Areas',
							multi: true,
							buckets: found.map((group) => ({
								value: group.key,
								label: group.label,
								count: group.total,
								active: false
							}))
						}
					]
				: [],
		results: groups.flatMap((group) => group.results),
		groups
	};
}

type ResponseSlice = Pick<SearchResponse, 'pagination' | 'facets' | 'results' | 'groups'>;

function searchScopes(request: SearchRequest): Promise<ResponseSlice> {
	if (
		request.surface === 'browse' &&
		request.scope !== 'all' &&
		request.scope in contentScopeConfigs
	) {
		return runSingleScopeBrowseSearch(request.scope as CoilKey, request);
	} else if (request.surface === 'admin') {
		const scopes =
			request.scope === 'all'
				? ([...PUBLIC_SEARCH_SCOPES, 'organizations', 'venues', 'sources'] as SearchIndexScope[])
				: [request.scope as SearchIndexScope];
		return runGroupedScopeSearch(request, scopes);
	} else if (request.scope === 'all') {
		return runGroupedScopeSearch(request, [...PUBLIC_SEARCH_SCOPES]);
	} else if (request.scope in contentScopeConfigs) {
		return runSingleScopeBrowseSearch(request.scope as CoilKey, request);
	}
	return runGroupedScopeSearch(request, [request.scope as SearchIndexScope]);
}

export async function runUnifiedSearch(input: SearchRequest): Promise<SearchResponse> {
	const request: SearchRequest = { ...restrictSearchRequestToSurface(input), fuzzy: undefined };
	const startedAt = Date.now();
	let responseSlice = await searchScopes(request);
	// Nothing matched as typed, so try again allowing one slip in each word.
	if (request.q.trim() && request.surface !== 'admin' && responseSlice.pagination.total === 0)
		responseSlice = await searchScopes({ ...request, fuzzy: true });
	return buildResponse(request, responseSlice, startedAt);
}

/** The answer to a request with nothing to look for yet, without reading the database. */
export function emptySearch(request: SearchRequest): SearchResponse {
	const pagination = buildPagination(1, request.limit, 0);
	return buildResponse(request, { pagination, facets: [], results: [], groups: [] }, Date.now());
}

function buildResponse(
	request: SearchRequest,
	responseSlice: ResponseSlice,
	startedAt: number
): SearchResponse {
	return {
		query: request.q,
		request,
		readiness: {
			state: 'ready',
			detail: 'ready',
			configured: true,
			available: true,
			settingsVersion: 'postgres',
			indexedScopes: [],
			missingScopes: [],
			mismatchedScopes: [],
			issues: []
		},
		resultSource: 'database',
		latencyMs: Date.now() - startedAt,
		pagination: responseSlice.pagination,
		facets: responseSlice.facets,
		groups: responseSlice.groups,
		results: responseSlice.results,
		suggestions: buildSuggestions(request),
		experience: buildExperience(request)
	};
}
