import { and, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { error } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import { addressKey, invitesTo, lockAddress } from '$lib/server/invite-address';
import { toPublicOrganization } from '$lib/server/public-item';
import {
	organizationClaimRequests,
	organizationInvites,
	organizations,
	user,
	userOrgMemberships
} from '$lib/server/db/schema';
import {
	ORG_CLAIM_STATUSES,
	ORG_MEMBERSHIP_ROLES,
	ORG_MEMBERSHIP_STATUSES,
	type OrganizationClaimStatus,
	type OrganizationMembershipRole,
	type OrganizationMembershipStatus
} from '$lib/data/kb';
import { createNotification, wantsOrganizationActivity } from '$lib/server/personalization';

export const ORGANIZATION_ROLE_PRIORITY: Record<OrganizationMembershipRole, number> = {
	editor: 1,
	admin: 2,
	owner: 3
};

export type OrganizationMembershipRow = typeof userOrgMemberships.$inferSelect;
export type OrganizationClaimRequestRow = typeof organizationClaimRequests.$inferSelect;
export type OrganizationInviteRow = typeof organizationInvites.$inferSelect;

type ClaimStatusResult = OrganizationClaimStatus | null;

function normalizeEmailDomain(email: string): string | null {
	const [, domain] = email.toLowerCase().trim().split('@');
	return domain?.trim() || null;
}

function makeInviteToken(): string {
	return crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
}

function assertMembershipRole(role: string): asserts role is OrganizationMembershipRole {
	if (!(ORG_MEMBERSHIP_ROLES as readonly string[]).includes(role)) {
		throw new Error(`Unsupported organization membership role: ${role}`);
	}
}

function assertMembershipStatus(status: string): asserts status is OrganizationMembershipStatus {
	if (!(ORG_MEMBERSHIP_STATUSES as readonly string[]).includes(status)) {
		throw new Error(`Unsupported organization membership status: ${status}`);
	}
}

function assertClaimStatus(status: string): asserts status is OrganizationClaimStatus {
	if (!(ORG_CLAIM_STATUSES as readonly string[]).includes(status)) {
		throw new Error(`Unsupported organization claim status: ${status}`);
	}
}

export function canManageOrganization(role: string | null | undefined): boolean {
	return role === 'editor' || role === 'admin' || role === 'owner';
}

export function canManageOrganizationSettings(role: string | null | undefined): boolean {
	return role === 'admin' || role === 'owner';
}

export function canManageOrganizationTeam(role: string | null | undefined): boolean {
	return role === 'owner';
}

export async function getUserOrganizationMembership(userId: string, organizationId: string) {
	const [membership] = await db
		.select()
		.from(userOrgMemberships)
		.where(
			and(
				eq(userOrgMemberships.userId, userId),
				eq(userOrgMemberships.organizationId, organizationId),
				eq(userOrgMemberships.status, 'active')
			)
		)
		.limit(1);

	if (!membership) return null;
	assertMembershipRole(membership.role);
	assertMembershipStatus(membership.status);
	return membership;
}

export async function requireOrganizationRole(
	userId: string | undefined,
	organizationId: string,
	minimumRole: OrganizationMembershipRole
) {
	if (!userId) throw error(401, 'Authentication required');

	const membership = await getUserOrganizationMembership(userId, organizationId);
	if (!membership) throw error(403, 'Organization membership required');

	assertMembershipRole(membership.role);
	if (ORGANIZATION_ROLE_PRIORITY[membership.role] < ORGANIZATION_ROLE_PRIORITY[minimumRole]) {
		throw error(403, 'Insufficient organization permissions');
	}

	return membership;
}

export async function listOrganizationMembers(organizationId: string) {
	const rows = await db
		.select({
			membership: userOrgMemberships,
			userName: user.name,
			userEmail: user.email
		})
		.from(userOrgMemberships)
		.innerJoin(user, eq(userOrgMemberships.userId, user.id))
		.where(
			and(
				eq(userOrgMemberships.organizationId, organizationId),
				eq(userOrgMemberships.status, 'active')
			)
		)
		.orderBy(user.name);

	return rows.map((row) => ({
		...row.membership,
		userName: row.userName,
		userEmail: row.userEmail
	}));
}

export async function listOrganizationInvites(organizationId: string) {
	// No token: the list reaches the team page, and a token is a working join link.
	return db
		.select({
			id: organizationInvites.id,
			email: organizationInvites.email,
			role: organizationInvites.role,
			expiresAt: organizationInvites.expiresAt,
			expired: sql<boolean>`${organizationInvites.expiresAt} <= now()`,
			createdAt: organizationInvites.createdAt
		})
		.from(organizationInvites)
		.where(
			and(
				eq(organizationInvites.organizationId, organizationId),
				isNull(organizationInvites.revokedAt),
				isNull(organizationInvites.acceptedAt)
			)
		)
		.orderBy(desc(organizationInvites.createdAt));
}

/**
 * Why the team form should not invite `email`, compared the way invites are, or null: the
 * issuer's own address or an active member's.
 */
export async function inviteConflict(organizationId: string, email: string, issuerId: string) {
	const [member] = await db
		.select({ userId: userOrgMemberships.userId })
		.from(userOrgMemberships)
		.innerJoin(user, eq(userOrgMemberships.userId, user.id))
		.where(
			and(
				eq(userOrgMemberships.organizationId, organizationId),
				eq(userOrgMemberships.status, 'active'),
				sql`${addressKey(user.email)} = ${addressKey(email)}`
			)
		)
		.limit(1);
	if (member) return member.userId === issuerId ? 'self' : 'member';
	const [self] = await db
		.select({ id: user.id })
		.from(user)
		.where(and(eq(user.id, issuerId), sql`${addressKey(user.email)} = ${addressKey(email)}`))
		.limit(1);
	return self ? 'self' : null;
}

export async function listOrganizationClaimRequests(organizationId: string) {
	const rows = await db
		.select({
			claim: organizationClaimRequests,
			requesterName: user.name,
			requesterEmail: user.email
		})
		.from(organizationClaimRequests)
		.innerJoin(user, eq(organizationClaimRequests.requesterUserId, user.id))
		.where(eq(organizationClaimRequests.organizationId, organizationId))
		.orderBy(desc(organizationClaimRequests.createdAt));

	return rows.map((row) => ({
		...row.claim,
		requesterName: row.requesterName,
		requesterEmail: row.requesterEmail
	}));
}

export async function listUserOrganizations(userId: string) {
	const rows = await db
		.select({
			membership: userOrgMemberships,
			organization: organizations
		})
		.from(userOrgMemberships)
		.innerJoin(organizations, eq(userOrgMemberships.organizationId, organizations.id))
		.where(and(eq(userOrgMemberships.userId, userId), eq(userOrgMemberships.status, 'active')))
		.orderBy(organizations.name);

	return rows.map((row) => ({
		...row.membership,
		organization: toPublicOrganization(row.organization)
	}));
}

export async function listUserOrganizationClaims(userId: string) {
	const rows = await db
		.select({
			claim: organizationClaimRequests,
			organization: organizations
		})
		.from(organizationClaimRequests)
		.innerJoin(organizations, eq(organizationClaimRequests.organizationId, organizations.id))
		.where(eq(organizationClaimRequests.requesterUserId, userId))
		.orderBy(desc(organizationClaimRequests.createdAt));

	return rows.map((row) => ({
		...row.claim,
		organization: toPublicOrganization(row.organization)
	}));
}

export async function getUserOrganizationClaimStatus(
	userId: string | undefined,
	organizationId: string
): Promise<ClaimStatusResult> {
	if (!userId) return null;

	const [claim] = await db
		.select({ status: organizationClaimRequests.status })
		.from(organizationClaimRequests)
		.where(
			and(
				eq(organizationClaimRequests.requesterUserId, userId),
				eq(organizationClaimRequests.organizationId, organizationId)
			)
		)
		.orderBy(desc(organizationClaimRequests.createdAt))
		.limit(1);

	if (!claim) return null;
	assertClaimStatus(claim.status);
	return claim.status;
}

/** A reason a claim cannot be sent or approved, safe to show the person. */
export class ClaimError extends Error {}

const OWNED = 'This organization already has an owner.';

/** Whether someone other than `exceptUserId` actively owns the organization. */
async function hasOtherOwner(
	executor: Pick<typeof db, 'select'>,
	organizationId: string,
	exceptUserId: string
) {
	const [owner] = await executor
		.select({ id: userOrgMemberships.id })
		.from(userOrgMemberships)
		.where(
			and(
				eq(userOrgMemberships.organizationId, organizationId),
				eq(userOrgMemberships.role, 'owner'),
				eq(userOrgMemberships.status, 'active'),
				sql`${userOrgMemberships.userId} <> ${exceptUserId}`
			)
		)
		.limit(1);
	return Boolean(owner);
}

export async function createOrganizationClaimRequest(input: {
	organizationId: string;
	requesterUserId: string;
	requestedEmail: string;
	evidence?: string | null;
}) {
	// Under the organization lock that claim review takes, so an approval that commits while
	// this runs is seen and an owned organization never gets a new pending claim.
	return db.transaction(async (tx) => {
		await tx
			.select({ id: organizations.id })
			.from(organizations)
			.where(eq(organizations.id, input.organizationId))
			.for('update');
		const [existingMembership] = await tx
			.select({ id: userOrgMemberships.id })
			.from(userOrgMemberships)
			.where(
				and(
					eq(userOrgMemberships.userId, input.requesterUserId),
					eq(userOrgMemberships.organizationId, input.organizationId),
					eq(userOrgMemberships.status, 'active')
				)
			)
			.limit(1);
		if (existingMembership) {
			throw new ClaimError('You already manage this organization.');
		}
		// The page hides the form once someone owns it; a form left open must not get past that.
		if (await hasOtherOwner(tx, input.organizationId, input.requesterUserId)) {
			throw new ClaimError(`${OWNED} Ask the owner to add you to the team.`);
		}

		const [pendingClaim] = await tx
			.select()
			.from(organizationClaimRequests)
			.where(
				and(
					eq(organizationClaimRequests.organizationId, input.organizationId),
					eq(organizationClaimRequests.requesterUserId, input.requesterUserId),
					eq(organizationClaimRequests.status, 'pending')
				)
			)
			.limit(1);

		if (pendingClaim) {
			return pendingClaim;
		}

		const emailDomain = normalizeEmailDomain(input.requestedEmail);
		const [created] = await tx
			.insert(organizationClaimRequests)
			.values({
				organizationId: input.organizationId,
				requesterUserId: input.requesterUserId,
				status: 'pending',
				requestedEmail: input.requestedEmail,
				emailDomain,
				evidence: input.evidence?.trim() || null
			})
			.returning();

		if (!created) throw new Error('Unable to create organization claim request');
		return created;
	});
}

export async function cancelOrganizationClaimRequest(input: {
	organizationId: string;
	requesterUserId: string;
}) {
	const [updated] = await db
		.update(organizationClaimRequests)
		.set({
			status: 'cancelled',
			updatedAt: new Date()
		})
		.where(
			and(
				eq(organizationClaimRequests.organizationId, input.organizationId),
				eq(organizationClaimRequests.requesterUserId, input.requesterUserId),
				eq(organizationClaimRequests.status, 'pending')
			)
		)
		.returning();

	return updated ?? null;
}

export async function reviewOrganizationClaimRequest(input: {
	claimRequestId: string;
	organizationId: string;
	reviewerId: string;
	status: Extract<OrganizationClaimStatus, 'approved' | 'denied'>;
	reviewNotes?: string | null;
	membershipRole?: OrganizationMembershipRole;
}) {
	const membershipRole = input.membershipRole ?? 'owner';
	assertMembershipRole(membershipRole);

	return db.transaction(async (tx) => {
		// One review per organization at a time, so two claims cannot both be made owner.
		await tx
			.select({ id: organizations.id })
			.from(organizations)
			.where(eq(organizations.id, input.organizationId))
			.for('update');
		const [claim] = await tx
			.select()
			.from(organizationClaimRequests)
			.where(
				and(
					eq(organizationClaimRequests.id, input.claimRequestId),
					// A claim posted from another organization's page must not be reviewed here.
					eq(organizationClaimRequests.organizationId, input.organizationId)
				)
			)
			.limit(1);

		if (!claim) throw new Error('Claim request not found');
		if (claim.status !== 'pending') return claim;
		if (
			input.status === 'approved' &&
			membershipRole === 'owner' &&
			(await hasOtherOwner(tx, claim.organizationId, claim.requesterUserId))
		) {
			throw new ClaimError(`${OWNED} Reject this claim, or ask the owner to add this person.`);
		}

		// Account rows before the claim, the order erasure takes them: the claim update and the new
		// membership hold key-share locks on these accounts, so take them now.
		await tx
			.select({ id: user.id })
			.from(user)
			.where(inArray(user.id, [claim.requesterUserId, input.reviewerId]))
			.orderBy(user.id)
			.for('key share');

		const [updatedClaim] = await tx
			.update(organizationClaimRequests)
			.set({
				status: input.status,
				reviewNotes: input.reviewNotes?.trim() || null,
				reviewedById: input.reviewerId,
				reviewedAt: new Date(),
				updatedAt: new Date()
			})
			// Only a still-pending claim: a review that committed after the read above wins.
			.where(
				and(
					eq(organizationClaimRequests.id, input.claimRequestId),
					eq(organizationClaimRequests.status, 'pending')
				)
			)
			.returning();

		if (!updatedClaim) {
			const [current] = await tx
				.select()
				.from(organizationClaimRequests)
				.where(eq(organizationClaimRequests.id, input.claimRequestId))
				.limit(1);
			return current ?? claim;
		}

		if (input.status === 'approved') {
			const [existingMembership] = await tx
				.select()
				.from(userOrgMemberships)
				.where(
					and(
						eq(userOrgMemberships.organizationId, claim.organizationId),
						eq(userOrgMemberships.userId, claim.requesterUserId)
					)
				)
				.limit(1);

			if (existingMembership) {
				await tx
					.update(userOrgMemberships)
					.set({
						role: membershipRole,
						status: 'active',
						acceptedAt: existingMembership.acceptedAt ?? new Date(),
						revokedAt: null
					})
					.where(eq(userOrgMemberships.id, existingMembership.id));
			} else {
				await tx.insert(userOrgMemberships).values({
					userId: claim.requesterUserId,
					organizationId: claim.organizationId,
					role: membershipRole,
					status: 'active',
					acceptedAt: new Date()
				});
			}
		}

		const [orgRow] = await tx
			.select({ name: organizations.name })
			.from(organizations)
			.where(eq(organizations.id, claim.organizationId))
			.limit(1);

		const orgName = orgRow?.name ?? 'this organization';
		if (await wantsOrganizationActivity(claim.requesterUserId)) {
			await createNotification({
				userId: claim.requesterUserId,
				type: `organization_claim_${input.status}`,
				title:
					input.status === 'approved'
						? `Claim approved for ${orgName}`
						: `Claim update for ${orgName}`,
				message:
					input.status === 'approved'
						? `You can now manage ${orgName} as part of your organization workspace.`
						: `Your organization claim request for ${orgName} was not approved.`,
				link: `/account/organizations`
			});
		}

		return updatedClaim;
	});
}

export async function inviteOrganizationMember(input: {
	organizationId: string;
	email: string;
	role: OrganizationMembershipRole;
	invitedById: string;
	/** An open invite to this address that the new one takes over from. */
	replaces?: string;
}) {
	assertMembershipRole(input.role);
	const normalizedEmail = input.email.trim().toLowerCase();
	const token = makeInviteToken();
	const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);

	// The invite is for whoever holds the address as the owner sends it, or for nobody yet. If
	// the address changes hands while this waits for a release to finish, the owner's intent
	// no longer holds, so nothing is sent.
	const holderOf = async (executor: Pick<typeof db, 'select'>) => {
		const holders = await executor
			.select({ id: user.id })
			.from(user)
			.where(sql`${addressKey(user.email)} = ${addressKey(normalizedEmail)}`)
			.orderBy(user.id)
			.limit(2);
		if (holders.length > 1) {
			throw new InviteError('More than one account uses that email. Ask an admin to fix it');
		}
		return holders[0]?.id ?? null;
	};
	const invite = await db.transaction(async (tx) => {
		const meant = await holderOf(tx);
		await lockAddress(tx, normalizedEmail);
		const invitee = await holderOf(tx);
		if (invitee !== meant) {
			throw new InviteError(
				'That email changed hands while the invite was being sent. Send it again'
			);
		}
		// The sender's account before any invite, the order erasure takes them.
		await tx
			.select({ id: user.id })
			.from(user)
			.where(eq(user.id, input.invitedById))
			.for('key share');
		await holdTeamOwner(tx, input.organizationId, input.invitedById);
		// Expired invites to this address give way to the new one. A new link also ends every
		// link to it that still works; a plain invite is refused while one does.
		const ended = await tx
			.update(organizationInvites)
			.set({ revokedAt: new Date() })
			.where(
				and(
					eq(organizationInvites.organizationId, input.organizationId),
					invitesTo(normalizedEmail),
					isNull(organizationInvites.acceptedAt),
					isNull(organizationInvites.revokedAt),
					input.replaces ? undefined : lte(organizationInvites.expiresAt, sql`now()`)
				)
			)
			.returning({ id: organizationInvites.id });
		if (input.replaces && !ended.some(({ id }) => id === input.replaces)) {
			throw new InviteError(INVITE_CLOSED);
		}
		const [waiting] = await tx
			.select({ id: organizationInvites.id })
			.from(organizationInvites)
			.where(
				and(
					eq(organizationInvites.organizationId, input.organizationId),
					invitesTo(normalizedEmail),
					isNull(organizationInvites.acceptedAt),
					isNull(organizationInvites.revokedAt)
				)
			)
			.limit(1);
		if (waiting) {
			throw new InviteError(
				'That email already has an invite waiting. Share the link you already made, or choose New link beside it'
			);
		}
		const [created] = await tx
			.insert(organizationInvites)
			.values({
				organizationId: input.organizationId,
				email: normalizedEmail,
				role: input.role,
				token,
				invitedById: input.invitedById,
				inviteeUserId: invitee,
				inviteeRecorded: true,
				expiresAt
			})
			.returning();
		return created;
	});

	if (!invite) throw new Error('Unable to create organization invite');

	if (invite.inviteeUserId && (await wantsOrganizationActivity(invite.inviteeUserId))) {
		const [organizationRow] = await db
			.select({ name: organizations.name })
			.from(organizations)
			.where(eq(organizations.id, input.organizationId))
			.limit(1);

		await createNotification({
			userId: invite.inviteeUserId,
			type: 'organization_invite',
			title: `Invitation to join ${organizationRow?.name ?? 'an organization'}`,
			message: 'You have been invited to join an organization workspace.',
			link: `/org-invites/${token}`
		});
	}

	return invite;
}

/** A reason an invite cannot be sent or accepted, safe to show. */
export class InviteError extends Error {}

const INVITE_CLOSED = 'That invite was already used or cancelled';

/**
 * Refuses unless this person owns the organization now, and keeps it so until the transaction
 * ends: a removal waits for this to finish, or is seen here. Take it before any invite row, the
 * order removal and acceptance use.
 */
async function holdTeamOwner(
	tx: Pick<typeof db, 'select'>,
	organizationId: string,
	userId: string
) {
	const [owner] = await tx
		.select({ id: userOrgMemberships.id })
		.from(userOrgMemberships)
		.where(
			and(
				eq(userOrgMemberships.organizationId, organizationId),
				eq(userOrgMemberships.userId, userId),
				eq(userOrgMemberships.status, 'active'),
				eq(userOrgMemberships.role, 'owner')
			)
		)
		.for('share');
	if (!owner) throw new InviteError('Only organization owners can change invites');
}

/** An open invite of this organization, by id. */
function openInvite(input: { organizationId: string; inviteId: string }) {
	return and(
		eq(organizationInvites.id, input.inviteId),
		eq(organizationInvites.organizationId, input.organizationId),
		isNull(organizationInvites.acceptedAt),
		isNull(organizationInvites.revokedAt)
	);
}

/** A new link for the person an open or expired invite was for. The old link stops working. */
export async function renewOrganizationInvite(input: {
	organizationId: string;
	inviteId: string;
	invitedById: string;
}) {
	const [invite] = await db
		.select({ email: organizationInvites.email, role: organizationInvites.role })
		.from(organizationInvites)
		.where(openInvite(input));
	if (!invite) throw new InviteError(INVITE_CLOSED);
	assertMembershipRole(invite.role);
	const conflict = await inviteConflict(input.organizationId, invite.email, input.invitedById);
	if (conflict === 'self') throw new InviteError('You are already on this team');
	if (conflict === 'member') throw new InviteError('That person is already on this team');
	return inviteOrganizationMember({
		organizationId: input.organizationId,
		email: invite.email,
		role: invite.role,
		invitedById: input.invitedById,
		replaces: input.inviteId
	});
}

/** Ends an invite nobody has used, so its link stops working. */
export async function cancelOrganizationInvite(input: {
	organizationId: string;
	inviteId: string;
	cancelledById: string;
}) {
	await db.transaction(async (tx) => {
		await holdTeamOwner(tx, input.organizationId, input.cancelledById);
		const [cancelled] = await tx
			.update(organizationInvites)
			.set({ revokedAt: new Date() })
			.where(openInvite(input))
			.returning({ id: organizationInvites.id });
		if (!cancelled) throw new InviteError(INVITE_CLOSED);
	});
}

export async function acceptOrganizationInvite(token: string, userId: string) {
	return db.transaction(async (tx) => {
		const [invite] = await tx
			.select()
			.from(organizationInvites)
			.where(eq(organizationInvites.token, token))
			.limit(1);

		if (!invite) throw new InviteError('Invite not found');
		if (invite.revokedAt) throw new InviteError('Invite has been revoked');
		if (invite.acceptedAt) throw new InviteError('Invite has already been accepted');
		if (invite.expiresAt.getTime() < Date.now()) throw new InviteError('Invite has expired');

		// Locked so an address change or erasure waits for this to finish, or is seen by it.
		const [invitee] = await tx
			.select({ matches: sql<boolean>`${addressKey(user.email)} = ${addressKey(invite.email)}` })
			.from(user)
			.where(eq(user.id, userId))
			.limit(1)
			.for('share');
		if (!invitee) throw new InviteError('User not found');
		if (!invitee.matches) {
			throw new InviteError('Invite email does not match the signed-in account');
		}
		// Only the account that held the address when the invite was sent, or, if none did, the
		// first to take it: releasing an address cancels its invites.
		if (!invite.inviteeRecorded) {
			throw new InviteError('This invite is out of date. Ask for a new invite');
		}
		if (invite.inviteeUserId !== null && invite.inviteeUserId !== userId) {
			throw new InviteError('This invite was sent to another account with this email');
		}

		// Account rows before membership rows, the order erasure takes them: the new membership
		// row will hold key-share locks on both accounts, so take the sender's now.
		if (invite.invitedById) {
			await tx
				.select({ id: user.id })
				.from(user)
				.where(eq(user.id, invite.invitedById))
				.for('key share');
		}

		// Locked so a merge of this organization waits for this to finish, or is seen by it.
		const [organization] = await tx
			.select({ id: organizations.id })
			.from(organizations)
			.where(eq(organizations.id, invite.organizationId))
			.for('share');
		if (!organization) throw new InviteError('This team just changed. Open the invite again');

		// Lock both membership rows before the invite, the same order revocation takes them, so
		// the two cannot deadlock and a removal that commits first is seen here. The two are
		// locked in id order, as a merge of organizations locks them.
		const memberships = await tx
			.select()
			.from(userOrgMemberships)
			.where(
				and(
					inArray(
						userOrgMemberships.userId,
						[userId, invite.invitedById].filter((id) => id !== null)
					),
					eq(userOrgMemberships.organizationId, invite.organizationId)
				)
			)
			.orderBy(userOrgMemberships.id)
			.for('update');
		const existingMembership = memberships.find((row) => row.userId === userId);
		// Roles of current members change on the team page, not through an invite: an invite
		// still open from before they joined (another live link, or an old one to a former
		// address) must not change their role.
		if (existingMembership?.status === 'active') {
			throw new InviteError('You are already on this team');
		}
		// An invite carries its issuer's authority, so it is good only while the issuer is still an
		// owner here.
		const issuer = memberships.find((row) => row.userId === invite.invitedById);
		if (issuer?.status !== 'active' || !canManageOrganizationTeam(issuer.role)) {
			throw new InviteError('The person who sent this invite can no longer add teammates');
		}
		// Revocation cancels invites to the member's current address only; one sent earlier to
		// another address they held must not bring them back.
		if (existingMembership?.revokedAt && invite.createdAt <= existingMembership.revokedAt) {
			throw new InviteError('Invite was issued before this member was removed');
		}

		// Spend the invite only if it is still live, so a revocation or removal that
		// commits after the read above cannot be overridden.
		const [acceptedInvite] = await tx
			.update(organizationInvites)
			.set({ acceptedAt: new Date() })
			.where(
				and(
					eq(organizationInvites.id, invite.id),
					isNull(organizationInvites.acceptedAt),
					isNull(organizationInvites.revokedAt),
					// The time now, not when this began: it may have waited for the locks above.
					gt(organizationInvites.expiresAt, sql`clock_timestamp()`)
				)
			)
			.returning();
		if (!acceptedInvite) throw new InviteError('Invite is no longer valid');

		if (existingMembership) {
			await tx
				.update(userOrgMemberships)
				.set({
					role: invite.role,
					status: 'active',
					invitedById: invite.invitedById,
					acceptedAt: new Date(),
					revokedAt: null
				})
				.where(eq(userOrgMemberships.id, existingMembership.id));
		} else {
			const [joined] = await tx
				.insert(userOrgMemberships)
				.values({
					userId,
					organizationId: invite.organizationId,
					role: invite.role,
					status: 'active',
					invitedById: invite.invitedById,
					acceptedAt: new Date()
				})
				// Another invite to this person accepted at the same moment joined first.
				.onConflictDoNothing({
					target: [userOrgMemberships.userId, userOrgMemberships.organizationId]
				})
				.returning({ id: userOrgMemberships.id });
			if (!joined) throw new InviteError('You are already on this team');
		}

		return acceptedInvite;
	});
}

export async function revokeOrganizationMembership(input: {
	organizationId: string;
	memberUserId: string;
	reviewerRole: OrganizationMembershipRole;
}) {
	const [membership] = await db
		.select()
		.from(userOrgMemberships)
		.where(
			and(
				eq(userOrgMemberships.organizationId, input.organizationId),
				eq(userOrgMemberships.userId, input.memberUserId),
				eq(userOrgMemberships.status, 'active')
			)
		)
		.limit(1);
	if (!membership) return null;

	if (input.reviewerRole !== 'owner') {
		throw new Error('Only organization owners can revoke memberships');
	}

	return db.transaction(async (tx) => {
		const [updated] = await tx
			.update(userOrgMemberships)
			.set({
				status: 'revoked',
				revokedAt: new Date()
			})
			.where(
				and(
					eq(userOrgMemberships.organizationId, input.organizationId),
					eq(userOrgMemberships.userId, input.memberUserId)
				)
			)
			.returning();

		// Cancel the member's unused invites, or they could rejoin with one, and the invites they
		// sent, which carried an authority they no longer have.
		const [member] = await tx
			.select({ email: user.email })
			.from(user)
			.where(eq(user.id, input.memberUserId))
			.limit(1);
		await tx
			.update(organizationInvites)
			.set({ revokedAt: new Date() })
			.where(
				and(
					eq(organizationInvites.organizationId, input.organizationId),
					or(
						eq(organizationInvites.invitedById, input.memberUserId),
						member ? invitesTo(member.email) : undefined
					),
					isNull(organizationInvites.acceptedAt),
					isNull(organizationInvites.revokedAt)
				)
			);

		return updated ?? null;
	});
}

export async function getOrganizationsForUserBySlugs(userId: string, slugs: string[]) {
	if (slugs.length === 0) return [];

	const rows = await db
		.select({
			membership: userOrgMemberships,
			organization: organizations
		})
		.from(userOrgMemberships)
		.innerJoin(organizations, eq(userOrgMemberships.organizationId, organizations.id))
		.where(
			and(
				eq(userOrgMemberships.userId, userId),
				eq(userOrgMemberships.status, 'active'),
				inArray(organizations.slug, slugs)
			)
		);

	return rows;
}

export async function getOrganizationWorkspaceContext(slug: string, userId: string | undefined) {
	const [organization] = await db
		.select()
		.from(organizations)
		.where(eq(organizations.slug, slug))
		.limit(1);
	if (!organization) throw error(404, 'Organization not found');

	const membership = userId ? await getUserOrganizationMembership(userId, organization.id) : null;
	if (!membership) throw error(403, 'Organization membership required');

	return { organization: toPublicOrganization(organization), membership };
}
