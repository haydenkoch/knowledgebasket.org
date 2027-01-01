import { error, redirect } from '@sveltejs/kit';
import { coilLabels, type CoilKey, type KBData } from '$lib/data/kb';
import { renamedFilters } from './label-spellings';
import { listingCard } from './listing-cards';
import { parseSearchRequestFromUrl, runUnifiedSearch } from './search-service';
import { isIndexableBrowseRequest } from './seo';
import { withPublicDataFallback } from './public-load';

type Collection = Exclude<CoilKey, 'events'>;

const defaults = {
	jobs: { limit: 6, sort: 'recent' },
	funding: { limit: 6, sort: 'date' },
	redpages: { limit: 12, sort: 'title' },
	toolbox: { limit: 18, sort: 'recent' }
} as const;

/** Links may still carry any spelling migration 0004 joined. */
function currentFilters(url: URL, scope: Collection) {
	const renamed = renamedFilters[scope];
	if (!renamed) return null;
	const chosen = url.searchParams.getAll(renamed.key);
	const values = chosen.map(renamed.current);
	if (values.every((value, index) => value === chosen[index])) return null;
	const next = new URL(url);
	next.searchParams.delete(renamed.key);
	for (const value of new Set(values)) next.searchParams.append(renamed.key, value);
	return next.pathname + next.search;
}

export async function loadBrowse<K extends Collection>(url: URL, scope: K) {
	const current = currentFilters(url, scope);
	if (current) redirect(302, current);
	const request = parseSearchRequestFromUrl(url, { surface: 'browse', ...defaults[scope] });
	// The route determines the card type, even if a search link carries another scope.
	request.scope = scope;
	if (
		scope === 'funding' &&
		!request.filters.status?.length &&
		url.searchParams.get('future') !== '0'
	) {
		request.filters.status = ['open', 'rolling'];
	}

	const { data: search } = await withPublicDataFallback(
		coilLabels[scope],
		() => runUnifiedSearch(request),
		null
	);
	if (!search) error(503, `${coilLabels[scope]} is temporarily unavailable. Please try again.`);

	// A saved page can disappear as listings close.
	if (request.page > search.pagination.totalPages) {
		const first = new URL(url);
		first.searchParams.delete('page');
		redirect(302, first.pathname + first.search);
	}
	const results = search.results.map(({ id, title, fields }) => ({
		id,
		title,
		fields: listingCard(scope, fields as KBData[K][number])
	}));
	return {
		search: {
			request: search.request,
			pagination: search.pagination,
			facets: search.facets,
			results
		},
		origin: url.origin,
		seoIndexable: isIndexableBrowseRequest(url)
	};
}
