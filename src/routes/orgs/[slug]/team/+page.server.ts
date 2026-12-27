import { error, fail, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { isUuid } from '$lib/server/uuid';
import {
	cancelOrganizationInvite,
	canManageOrganizationTeam,
	getOrganizationWorkspaceContext,
	InviteError,
	inviteConflict,
	inviteOrganizationMember,
	listOrganizationClaimRequests,
	listOrganizationInvites,
	listOrganizationMembers,
	renewOrganizationInvite,
	revokeOrganizationMembership
} from '$lib/server/organization-access';

type TeamEvent = Pick<RequestEvent, 'locals' | 'params' | 'request'>;

/** The open invite an owner acts on. */
async function ownersInvite({ locals, params, request }: TeamEvent) {
	const context = await getOrganizationWorkspaceContext(params.slug!, locals.user?.id);
	if (!canManageOrganizationTeam(context.membership.role)) {
		return { failed: fail(403, { error: 'Only organization owners can change invites.' }) };
	}
	const inviteId = (await request.formData()).get('inviteId')?.toString() ?? '';
	if (!isUuid(inviteId)) return { failed: fail(400, { error: 'Invite is required.' }) };
	return { invite: { organizationId: context.organization.id, inviteId } };
}

function inviteProblem(cause: unknown) {
	if (cause instanceof InviteError) return fail(409, { error: `${cause.message}.` });
	throw cause;
}

export const load: PageServerLoad = async ({ locals, params }) => {
	const context = await getOrganizationWorkspaceContext(params.slug, locals.user?.id);
	if (!canManageOrganizationTeam(context.membership.role)) {
		throw error(403, 'Only organization owners can manage team access.');
	}

	const [members, invites, claims] = await Promise.all([
		listOrganizationMembers(context.organization.id),
		listOrganizationInvites(context.organization.id),
		listOrganizationClaimRequests(context.organization.id)
	]);

	return { ...context, members, invites, claims };
};

export const actions: Actions = {
	invite: async ({ locals, params, request, url }) => {
		const context = await getOrganizationWorkspaceContext(params.slug, locals.user?.id);
		if (!canManageOrganizationTeam(context.membership.role)) {
			return fail(403, { error: 'Only organization owners can invite teammates.' });
		}

		const formData = await request.formData();
		const email = formData.get('email')?.toString().trim() ?? '';
		const role = formData.get('role')?.toString().trim() ?? 'editor';
		if (!email) return fail(400, { error: 'Invite email is required.' });
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
			return fail(400, { error: 'Enter a full email address, like name@example.org.' });
		}
		const conflict = await inviteConflict(context.organization.id, email, locals.user!.id);
		if (conflict === 'self') return fail(400, { error: 'You are already on this team.' });
		if (conflict === 'member') {
			return fail(400, { error: 'That person is already on this team.' });
		}

		let invite;
		try {
			invite = await inviteOrganizationMember({
				organizationId: context.organization.id,
				email,
				role: role === 'admin' || role === 'owner' ? role : 'editor',
				invitedById: locals.user!.id
			});
		} catch (cause) {
			return inviteProblem(cause);
		}

		return {
			success: true,
			inviteEmail: invite.email,
			inviteLink: `${url.origin}/org-invites/${invite.token}`
		};
	},
	renewInvite: async (event) => {
		const { failed, invite } = await ownersInvite(event);
		if (failed) return failed;
		try {
			const renewed = await renewOrganizationInvite({
				...invite,
				invitedById: event.locals.user!.id
			});
			return {
				success: true,
				inviteEmail: renewed.email,
				inviteLink: `${event.url.origin}/org-invites/${renewed.token}`
			};
		} catch (cause) {
			return inviteProblem(cause);
		}
	},
	cancelInvite: async (event) => {
		const { failed, invite } = await ownersInvite(event);
		if (failed) return failed;
		try {
			await cancelOrganizationInvite({ ...invite, cancelledById: event.locals.user!.id });
		} catch (cause) {
			return inviteProblem(cause);
		}
		return { success: true, inviteCancelled: true };
	},
	revoke: async ({ locals, params, request }) => {
		const context = await getOrganizationWorkspaceContext(params.slug, locals.user?.id);
		if (!canManageOrganizationTeam(context.membership.role)) {
			return fail(403, { error: 'Only organization owners can remove teammates.' });
		}

		const formData = await request.formData();
		const memberUserId = formData.get('memberUserId')?.toString().trim() ?? '';
		if (!memberUserId) return fail(400, { error: 'Member is required.' });

		await revokeOrganizationMembership({
			organizationId: context.organization.id,
			memberUserId,
			reviewerRole: context.membership.role as 'editor' | 'admin' | 'owner'
		});

		return { success: true };
	}
};
