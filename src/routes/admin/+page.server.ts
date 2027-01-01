import { openPrivacyCount } from '$lib/server/privacy-review';
import { pageNumber, stayOnList } from '$lib/server/paging';
import type { Actions, PageServerLoad } from './$types';
import { getAdminQueueSnapshot, REVIEW_PAGE_SIZE } from '$lib/server/admin-review';
import { _createInboxActions } from '$lib/server/admin-work-queue';
import { adminActions, adminLoad } from '$lib/server/access-control';
import { coilLabels } from '$lib/data/kb';

export const load: PageServerLoad = adminLoad(async ({ url, locals }) => {
	const isAdmin = locals?.user?.role === 'admin';
	const wanted = url.searchParams.get('tab') ?? 'all';
	const single = wanted in coilLabels || wanted === 'sources' || (isAdmin && wanted === 'claims');
	const tab = single || wanted === 'submissions' ? wanted : 'all';
	const page = pageNumber(url);
	const [snapshot, privacyCount] = await Promise.all([
		getAdminQueueSnapshot(tab, page, isAdmin),
		tab === 'all' && isAdmin ? openPrivacyCount() : 0
	]);
	const { total } = snapshot;
	stayOnList(url, page, total, REVIEW_PAGE_SIZE);
	return {
		tab,
		sections: snapshot.sections.filter(({ items }) => items.length),
		counts: snapshot.sections
			.filter(({ key }) => isAdmin || key !== 'claims')
			.map(({ key, title, waiting }) => ({
				tab: key === 'source_candidates' ? 'sources' : key,
				title,
				count: waiting
			})),
		everything: snapshot.everything,
		privacyCount,
		total,
		sourceIssues: snapshot.sourceIssues,
		page,
		pageSize: REVIEW_PAGE_SIZE
	};
});

export const actions: Actions = adminActions(_createInboxActions());
