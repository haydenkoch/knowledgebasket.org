import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'refuses to review a claim from another organization',
	async () => {
		const { db } = await import('$lib/server/db');
		const { organizationClaimRequests, organizations, user, userOrgMemberships } =
			await import('$lib/server/db/schema');
		const { reviewOrganizationClaimRequest } = await import('$lib/server/organization-access');
		const { eq, inArray } = await import('drizzle-orm');
		const userId = crypto.randomUUID();
		const reviewerId = crypto.randomUUID();
		await db.insert(user).values([
			{ id: userId, name: 'Requester', email: userId + '@example.test' },
			{ id: reviewerId, name: 'Reviewer', email: reviewerId + '@example.test', role: 'admin' }
		]);
		const [pageOrg, otherOrg] = await db
			.insert(organizations)
			.values([
				{ slug: crypto.randomUUID(), name: 'Page org' },
				{ slug: crypto.randomUUID(), name: 'Other org' }
			])
			.returning();
		try {
			const [claim] = await db
				.insert(organizationClaimRequests)
				.values({
					organizationId: otherOrg.id,
					requesterUserId: userId,
					requestedEmail: userId + '@example.test'
				})
				.returning();

			await expect(
				reviewOrganizationClaimRequest({
					claimRequestId: claim.id,
					organizationId: pageOrg.id,
					reviewerId,
					status: 'approved'
				})
			).rejects.toThrow('Claim request not found');

			const [after] = await db
				.select()
				.from(organizationClaimRequests)
				.where(eq(organizationClaimRequests.id, claim.id));
			expect(after.status).toBe('pending');
			const memberships = await db
				.select()
				.from(userOrgMemberships)
				.where(eq(userOrgMemberships.userId, userId));
			expect(memberships).toEqual([]);
		} finally {
			await db.delete(organizations).where(inArray(organizations.id, [pageOrg.id, otherOrg.id]));
			await db.delete(user).where(inArray(user.id, [userId, reviewerId]));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'does not grant ownership when a deny commits while the approval is in flight',
	async () => {
		const { default: postgres } = await import('postgres');
		const { db } = await import('$lib/server/db');
		const { organizationClaimRequests, organizations, user, userOrgMemberships } =
			await import('$lib/server/db/schema');
		const { reviewOrganizationClaimRequest } = await import('$lib/server/organization-access');
		const { eq, inArray } = await import('drizzle-orm');
		const sql = postgres(process.env.DATABASE_URL!, { max: 2 });
		const userId = crypto.randomUUID();
		const reviewerId = crypto.randomUUID();
		await db.insert(user).values([
			{ id: userId, name: 'Requester', email: userId + '@example.test' },
			{ id: reviewerId, name: 'Reviewer', email: reviewerId + '@example.test', role: 'admin' }
		]);
		const [org] = await db
			.insert(organizations)
			.values({ slug: crypto.randomUUID(), name: 'Claimed org' })
			.returning();
		try {
			const [claim] = await db
				.insert(organizationClaimRequests)
				.values({
					organizationId: org.id,
					requesterUserId: userId,
					requestedEmail: userId + '@example.test'
				})
				.returning();

			// A second reviewer holds the claim row and denies it while the approval waits.
			let release!: () => void;
			let markLocked!: () => void;
			const released = new Promise<void>((resolve) => (release = resolve));
			const locked = new Promise<void>((resolve) => (markLocked = resolve));
			const denier = sql.begin(async (tx) => {
				await tx.unsafe('select id from organization_claim_requests where id = $1 for update', [
					claim.id
				]);
				markLocked();
				await released;
				await tx.unsafe("update organization_claim_requests set status = 'denied' where id = $1", [
					claim.id
				]);
			});
			await locked;
			const approving = reviewOrganizationClaimRequest({
				claimRequestId: claim.id,
				organizationId: org.id,
				reviewerId,
				status: 'approved'
			});

			for (let attempt = 0; ; attempt++) {
				const [{ waiting }] = await sql`select count(*)::int as waiting from pg_stat_activity
					where wait_event_type = 'Lock' and query ilike '%organization_claim_requests%'`;
				if (waiting > 0) break;
				if (attempt === 100) throw new Error('approval never waited on the claim lock');
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
			release();
			await denier;

			expect((await approving).status).toBe('denied');
			const [after] = await db
				.select()
				.from(organizationClaimRequests)
				.where(eq(organizationClaimRequests.id, claim.id));
			expect(after.status).toBe('denied');
			const memberships = await db
				.select()
				.from(userOrgMemberships)
				.where(eq(userOrgMemberships.userId, userId));
			expect(memberships).toEqual([]);
		} finally {
			await sql.end({ timeout: 5 });
			await db.delete(organizations).where(eq(organizations.id, org.id));
			await db.delete(user).where(inArray(user.id, [userId, reviewerId]));
		}
	}
);
