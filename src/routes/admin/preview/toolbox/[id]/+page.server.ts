import type { PageServerLoad } from './$types';
import { error, redirect } from '@sveltejs/kit';
import { getResourceById } from '$lib/server/toolbox';
import { adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async ({ params }) => {
	const resource = await getResourceById(params.id);
	if (!resource) throw error(404, 'Resource not found');
	if (!resource.slug) error(404, 'Listing has no address.');
	redirect(303, '/toolbox/' + encodeURIComponent(resource.slug) + '?preview=1');
});
