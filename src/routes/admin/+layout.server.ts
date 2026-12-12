import { env } from '$env/dynamic/private';
import type { LayoutServerLoad } from './$types';
import { requireAdminPageAccess } from '$lib/server/access-control';

export const load: LayoutServerLoad = async (event) => {
	const user = requireAdminPageAccess(event, '/admin');
	return { user, legacyImportEnabled: env.ALLOW_LEGACY_EVENT_IMPORT === 'true' };
};
