import type { PageServerLoad } from './$types';
import { error, redirect } from '@sveltejs/kit';
import { getBusinessById } from '$lib/server/red-pages';

export const load: PageServerLoad = async ({ params }) => {
	const business = await getBusinessById(params.id);
	if (!business) throw error(404, 'Listing not found');
	if (!business.slug) error(404, 'Listing has no address.');
	redirect(303, '/red-pages/' + encodeURIComponent(business.slug) + '?preview=1');
};
