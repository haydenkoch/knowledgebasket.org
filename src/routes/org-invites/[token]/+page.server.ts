import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { requireAuthenticatedUser } from '$lib/server/access-control';
import { db } from '$lib/server/db';
import { organizationInvites, organizations, user } from '$lib/server/db/schema';
import { eq, sql } from 'drizzle-orm';
import { addressKey } from '$lib/server/invite-address';
import { acceptOrganizationInvite, InviteError } from '$lib/server/organization-access';
import { captureServerError } from '$lib/server/observability';

export const load: PageServerLoad = async ({ params, locals, url }) => {
	if (!locals.user) {
		throw redirect(303, `/auth/login?redirect=${encodeURIComponent(url.pathname)}`);
	}

	const [row] = await db
		.select({
			email: organizationInvites.email,
			role: organizationInvites.role,
			revokedAt: organizationInvites.revokedAt,
			acceptedAt: organizationInvites.acceptedAt,
			expiresAt: organizationInvites.expiresAt,
			inviteeUserId: organizationInvites.inviteeUserId,
			inviteeRecorded: organizationInvites.inviteeRecorded,
			// The same comparison acceptance makes, against the account as stored.
			forThisAccount: sql<boolean>`coalesce((select ${addressKey(user.email)} from ${user}
				where ${user.id} = ${locals.user.id}) = ${addressKey(organizationInvites.email)}, false)`,
			organizationName: organizations.name
		})
		.from(organizationInvites)
		.innerJoin(organizations, eq(organizationInvites.organizationId, organizations.id))
		.where(eq(organizationInvites.token, params.token))
		.limit(1);

	if (!row) throw error(404, 'Invite not found');
	// Do not reveal who the invite is for to a different signed-in account.
	if (!row.forThisAccount || (row.inviteeUserId !== null && row.inviteeUserId !== locals.user.id)) {
		throw error(
			403,
			'This invite is for a different account. Sign in with the email address it was sent to.'
		);
	}

	// An invite that can no longer be used says so instead of offering Accept.
	const askAgain = `Ask an owner of ${row.organizationName} to send a new one.`;
	const closed = row.acceptedAt
		? 'This invite has already been accepted. Your organizations are listed in your account.'
		: row.revokedAt
			? `This invite was cancelled. ${askAgain}`
			: row.expiresAt.getTime() < Date.now()
				? `This invite has expired. ${askAgain}`
				: !row.inviteeRecorded
					? `This invite is out of date. ${askAgain}`
					: null;

	return {
		closed,
		invite: { email: row.email, role: row.role },
		organizationName: row.organizationName
	};
};

export const actions: Actions = {
	accept: async ({ locals, params }) => {
		const user = requireAuthenticatedUser(locals);
		let invite;
		try {
			invite = await acceptOrganizationInvite(params.token, user.id);
		} catch (cause) {
			// The invite expired, was cancelled or was used since the page loaded.
			if (cause instanceof InviteError) return fail(400, { error: `${cause.message}.` });
			// Anything else may be a database error carrying SQL and parameters.
			await captureServerError('org_invite_accept_failed', cause);
			return fail(500, { error: 'This invite could not be accepted. Please try again.' });
		}
		throw redirect(303, `/account/organizations?inviteAccepted=${invite.organizationId}`);
	}
};
