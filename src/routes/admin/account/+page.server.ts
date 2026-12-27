import type { PageServerLoad } from './$types';
import { adminLoad } from '$lib/server/access-control';

export const load: PageServerLoad = adminLoad(async ({ locals }) => {
	const user = locals.user;
	return {
		user: user ? { name: user.name, email: user.email, role: user.role, image: user.image } : null
	};
});
