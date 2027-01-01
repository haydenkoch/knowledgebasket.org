import { error } from '@sveltejs/kit';
import { adminLoad } from '$lib/server/access-control';

/** An unknown admin address keeps the admin around its "not found" message. */
export const load = adminLoad(() => {
	throw error(404, 'Page not found');
});
