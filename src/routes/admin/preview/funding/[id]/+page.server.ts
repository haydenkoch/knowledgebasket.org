import type { PageServerLoad } from './$types';
import { error, redirect } from '@sveltejs/kit';
import { getFundingById } from '$lib/server/funding';

export const load: PageServerLoad = async ({ params }) => {
	const funding = await getFundingById(params.id);
	if (!funding) throw error(404, 'Funding item not found');
	if (!funding.slug) error(404, 'Listing has no address.');
	redirect(303, '/funding/' + encodeURIComponent(funding.slug) + '?preview=1');
};
