import type { PageServerLoad } from './$types';
import { error, redirect } from '@sveltejs/kit';
import { getFundingById } from '$lib/server/funding';
import { adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async ({ params }) => {
	const funding = await getFundingById(params.id);
	if (!funding) throw error(404, 'Funding item not found');
	if (!funding.slug) error(404, 'Listing has no address.');
	redirect(303, '/funding/' + encodeURIComponent(funding.slug) + '?preview=1');
});
