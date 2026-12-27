import type { LayoutServerLoad } from './$types';
import {
	canManageOrganizationSettings,
	canManageOrganizationTeam,
	getOrganizationWorkspaceContext
} from '$lib/server/organization-access';

export const load: LayoutServerLoad = async ({ locals, params }) => {
	const { organization, membership } = await getOrganizationWorkspaceContext(
		params.slug,
		locals.user?.id
	);

	return {
		organization,
		membership,
		// Which workspace pages this person can open, so the page only offers those.
		can: {
			settings: canManageOrganizationSettings(membership.role),
			team: canManageOrganizationTeam(membership.role)
		}
	};
};
