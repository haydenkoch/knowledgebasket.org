import { error, redirect } from '@sveltejs/kit';
import { coilLabels, type CoilKey } from '$lib/data/kb';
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

export async function loadBrowse(url: URL, scope: Collection) {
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
	return { search, origin: url.origin, seoIndexable: isIndexableBrowseRequest(url) };
}
