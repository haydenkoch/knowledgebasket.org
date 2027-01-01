import type { PageServerLoad } from './$types';
import { parseSearchRequestFromUrl, runUnifiedSearch } from '$lib/server/search-service';
import { siteAdminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = siteAdminLoad(async ({ url }) => {
	const request = parseSearchRequestFromUrl(url, { surface: 'global', limit: 5 });
	return {
		query: request.q,
		groups: request.q ? (await runUnifiedSearch({ ...request, scope: 'all' })).groups : []
	};
});
