import { openPrivacyCount } from '$lib/server/privacy-review';
import { redirect } from '@sveltejs/kit';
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
	const asked = Number(url.searchParams.get('page'));
	const page = single && Number.isSafeInteger(asked) && asked > 1 ? asked : 1;
	const [snapshot, privacyCount] = await Promise.all([
		getAdminQueueSnapshot(tab, page),
		tab === 'all' && isAdmin ? openPrivacyCount() : 0
	]);
	// Claims are decided on the organization page, which only site admins can open.
	const sections = snapshot.sections.filter(({ key }) => isAdmin || key !== 'claims');
	const visible = sections.filter(({ key }) => {
		if (tab === 'all') return true;
		if (tab === 'submissions') return key in coilLabels;
		return tab === 'sources' ? key === 'source_candidates' : key === tab;
	});
	if (page > 1 && !visible.some((section) => section.items.length))
		redirect(302, `/admin?tab=${tab}`);
	return {
		tab,
		sections: visible.filter((section) => section.count > 0),
		counts: sections.map(({ key, title, count }) => ({
			tab: key === 'source_candidates' ? 'sources' : key,
			title,
			count
		})),
		privacyCount,
		total: visible.reduce((sum, section) => sum + section.count, 0),
		sourceIssues: snapshot.sourceIssues,
		page,
		pageSize: single ? REVIEW_PAGE_SIZE : null
	};
});

export const actions: Actions = adminActions(_createInboxActions());
