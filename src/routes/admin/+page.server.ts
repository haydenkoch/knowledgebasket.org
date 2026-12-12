import { openPrivacyCount } from '$lib/server/privacy-review';
import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getAdminQueueSnapshot } from '$lib/server/admin-review';
import { _createInboxActions } from '$lib/server/admin-work-queue';

export const load: PageServerLoad = async ({ url, locals }) => {
	const tab = url.searchParams.get('tab');
	const page = Number(url.searchParams.get('page'));
	const claimPage = tab === 'claims' && Number.isSafeInteger(page) && page > 1 ? page : 1;
	const [{ sections, sourceIssues, limit }, privacyCount] = await Promise.all([
		getAdminQueueSnapshot(claimPage),
		(!tab || tab === 'all') && locals?.user?.role === 'admin' ? openPrivacyCount() : 0
	]);
	const visible = sections.filter(({ key }) => {
		if (tab === 'sources') return key === 'source_candidates';
		if (tab === 'events' || tab === 'claims') return key === tab;
		if (tab === 'submissions')
			return key !== 'events' && key !== 'source_candidates' && key !== 'claims';
		return true;
	});
	if (claimPage > 1 && !visible.some((section) => section.items.length))
		redirect(302, '/admin?tab=claims');
	return {
		tab: visible.length === sections.length ? 'all' : tab,
		sections: visible.filter((section) => section.count > 0),
		privacyCount,
		total: (privacyCount ?? 0) + visible.reduce((sum, section) => sum + section.count, 0),
		sourceIssues,
		claimPage,
		limit
	};
};

export const actions: Actions = _createInboxActions();
