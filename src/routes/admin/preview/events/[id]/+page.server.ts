import type { PageServerLoad } from './$types';
import { error, redirect } from '@sveltejs/kit';
import { getEventById } from '$lib/server/events';
import { adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async ({ params }) => {
	const event = await getEventById(params.id);
	if (!event) throw error(404, 'Event not found');
	if (!event.slug) error(404, 'Listing has no address.');
	redirect(303, '/events/' + encodeURIComponent(event.slug) + '?preview=1');
});
