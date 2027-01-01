import type { PageServerLoad } from './$types';
import { getEventsByOrganizationIdForWorkspace } from '$lib/server/events';
import { getJobsByOrganizationIdForWorkspace } from '$lib/server/jobs';
import { getResourcesByOrganizationIdForWorkspace } from '$lib/server/toolbox';
import { listOrganizationMembers, listOrganizationInvites } from '$lib/server/organization-access';

export const load: PageServerLoad = async ({ parent }) => {
	const { organization } = await parent();
	const [events, jobs, resources, members, invites] = await Promise.all([
		getEventsByOrganizationIdForWorkspace(organization.id),
		getJobsByOrganizationIdForWorkspace(organization.id),
		getResourcesByOrganizationIdForWorkspace(organization.id),
		listOrganizationMembers(organization.id),
		listOrganizationInvites(organization.id)
	]);

	// Every member can open this page, so send counts only: no emails or invite tokens.
	return {
		eventCount: events.length,
		jobCount: jobs.length,
		resourceCount: resources.length,
		recent: [events, jobs, resources].flatMap((listings) =>
			listings.slice(0, 2).map(({ title, status }) => ({ title, status }))
		),
		memberCount: members.length,
		inviteCount: invites.filter((invite) => !invite.expired).length
	};
};
