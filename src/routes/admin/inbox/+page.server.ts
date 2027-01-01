import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async ({ url }) => {
	throw redirect(307, `/admin${url.search}`);
});
