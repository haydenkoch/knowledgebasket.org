import type { Actions, PageServerLoad } from './$types';
import { error } from '@sveltejs/kit';
import { loadSourceOpsDetail, _createSourceRunActions } from '$lib/server/admin-source-pages';
import { adminActions, adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async ({ params }) => {
	const detail = await loadSourceOpsDetail(params.id);
	if (!detail) throw error(404, 'Source not found');
	return detail;
});

export const actions: Actions = adminActions(_createSourceRunActions());
