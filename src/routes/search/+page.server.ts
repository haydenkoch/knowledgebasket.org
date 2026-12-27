import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import {
	emptySearch,
	parseSearchRequestFromUrl,
	restrictSearchRequestToSurface,
	runUnifiedSearch
} from '$lib/server/search-service';

export const load: PageServerLoad = async ({ url }) => {
	const searchRequest = restrictSearchRequestToSurface(
		parseSearchRequestFromUrl(url, {
			surface: 'global',
			scope: 'all',
			limit: 12,
			sort: 'relevance'
		})
	);
	// The page shows its section links, not results, until there is something to look for.
	const nothingAsked =
		searchRequest.q.length < 2 &&
		searchRequest.scope === 'all' &&
		!searchRequest.dateFrom &&
		!searchRequest.dateTo;
	const search = nothingAsked ? emptySearch(searchRequest) : await runUnifiedSearch(searchRequest);
	// All sections together show the top of each section and have no later pages.
	const lastPage = searchRequest.scope === 'all' ? 1 : search.pagination.totalPages;
	if (searchRequest.page > lastPage) {
		const clamped = new URL(url);
		if (lastPage <= 1) clamped.searchParams.delete('page');
		else clamped.searchParams.set('page', String(lastPage));
		redirect(302, clamped.pathname + clamped.search);
	}

	return {
		search,
		seoIndexable: false,
		origin: url.origin
	};
};
