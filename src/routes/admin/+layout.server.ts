import { env } from '$env/dynamic/private';
import type { LayoutServerLoad } from './$types';
import { getWaitingCount } from '$lib/server/admin-review';
import { requireAdminPageAccess } from '$lib/server/access-control';
import { SIDEBAR_COOKIE_NAME } from '$lib/components/ui/sidebar/constants';

export const load: LayoutServerLoad = async (event) => {
	const user = requireAdminPageAccess(event, '/admin');
	// Reading the address counts again on every page, so the number keeps up with the work.
	void event.url.pathname;
	return {
		user,
		// Only a hint in the sidebar: a page still opens when it can not be counted.
		waiting: await getWaitingCount(user.role === 'admin').catch((error) => {
			console.error('Could not count the inbox', error);
			return 0;
		}),
		// Remembered in the browser when the person allows preference cookies.
		sidebarOpen: event.cookies.get(SIDEBAR_COOKIE_NAME) !== 'false',
		legacyImportEnabled: env.ALLOW_LEGACY_EVENT_IMPORT === 'true'
	};
};
