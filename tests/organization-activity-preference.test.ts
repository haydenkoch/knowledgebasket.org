import { afterAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';

// A member who turned off in-app organization activity gets no claim or invite notice.
// Everyone else (including members who never opened their settings) still gets them.

const databaseUrl = process.env.DATABASE_URL;
const sql = postgres(databaseUrl ?? 'postgres://kb:kbdev@localhost:5432/kb', { max: 1 });
const orgIds: string[] = [];
const userIds: string[] = [];

afterAll(async () => {
	if (orgIds.length) await sql`delete from organizations where id in ${sql(orgIds)}`;
	if (userIds.length) await sql`delete from "user" where id in ${sql(userIds)}`;
	await sql.end({ timeout: 5 });
});

async function setup(optedOut: boolean) {
	const { db } = await import('$lib/server/db');
	const {
		notificationPreferences,
		organizations,
		organizationClaimRequests,
		user,
		userOrgMemberships
	} = await import('$lib/server/db/schema');
	const memberId = crypto.randomUUID();
	const staffId = crypto.randomUUID();
	await db.insert(user).values([
		{ id: memberId, name: 'Member', email: `${memberId}@example.test` },
		{ id: staffId, name: 'Staff', email: `${staffId}@example.test`, role: 'admin' }
	]);
	userIds.push(memberId, staffId);
	if (optedOut)
		await db.insert(notificationPreferences).values({ userId: memberId, inAppOrgActivity: false });
	const [claimed, inviting] = await db
		.insert(organizations)
		.values([
			{ slug: crypto.randomUUID(), name: 'Claimed org' },
			{ slug: crypto.randomUUID(), name: 'Inviting org' }
		])
		.returning();
	orgIds.push(claimed.id, inviting.id);
	await db.insert(userOrgMemberships).values({
		userId: staffId,
		organizationId: inviting.id,
		role: 'owner',
		status: 'active'
	});
	const [claim] = await db
		.insert(organizationClaimRequests)
		.values({
			organizationId: claimed.id,
			requesterUserId: memberId,
			requestedEmail: `${memberId}@example.test`
		})
		.returning();
	return { memberId, staffId, claimed, inviting, claim };
}

async function notices(userId: string) {
	const rows = await sql`select type from notifications where user_id = ${userId} order by type`;
	return rows.map((row) => row.type);
}

describe.runIf(Boolean(databaseUrl))('organization activity preference', () => {
	it.each([
		[false, ['organization_claim_approved', 'organization_invite']],
		[true, []]
	])('opted out: %s → claim and invite notices %j', async (optedOut, expected) => {
		const access = await import('$lib/server/organization-access');
		const { memberId, staffId, claimed, inviting, claim } = await setup(optedOut);
		await access.reviewOrganizationClaimRequest({
			claimRequestId: claim.id,
			organizationId: claimed.id,
			reviewerId: staffId,
			status: 'approved'
		});
		await access.inviteOrganizationMember({
			organizationId: inviting.id,
			email: `${memberId}@example.test`,
			role: 'editor',
			invitedById: staffId
		});
		expect(await notices(memberId)).toEqual(expected);
	});
});
