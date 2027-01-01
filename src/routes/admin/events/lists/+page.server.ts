import type { PageServerLoad } from './$types';
import { redirect } from '@sveltejs/kit';
import { adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async () => {
	throw redirect(307, '/admin/events?tab=lists');
});
