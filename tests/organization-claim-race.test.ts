import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'a claim reviewed twice at once has one outcome',
	async () => {
		const { db } = await import('$lib/server/db');
		const { notifications, organizationClaimRequests, organizations, user, userOrgMemberships } =
			await import('$lib/server/db/schema');
		const { reviewOrganizationClaimRequest } = await import('$lib/server/organization-access');
		const { and, eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [org] = await db
			.insert(organizations)
			.values({ name: 'Org ' + marker, slug: 'org-' + marker })
			.returning({ id: organizations.id });
		const [requester, reviewer] = [crypto.randomUUID(), crypto.randomUUID()];
		await db.insert(user).values([
			{ id: requester, name: 'Requester', email: requester + '@example.test' },
			{ id: reviewer, name: 'Reviewer', email: reviewer + '@example.test' }
		]);
		try {
			const [claim] = await db
				.insert(organizationClaimRequests)
				.values({
					organizationId: org.id,
					requesterUserId: requester,
					requestedEmail: requester + '@example.test'
				})
				.returning({ id: organizationClaimRequests.id });
			const input = { claimRequestId: claim.id, organizationId: org.id, reviewerId: reviewer };
			// Two staff, or a double submit, decide the same pending claim.
			await Promise.all([
				reviewOrganizationClaimRequest({ ...input, status: 'approved' }),
				reviewOrganizationClaimRequest({ ...input, status: 'denied' })
			]);
			const [final] = await db
				.select({ status: organizationClaimRequests.status })
				.from(organizationClaimRequests)
				.where(eq(organizationClaimRequests.id, claim.id));
			const members = await db
				.select({ id: userOrgMemberships.id })
				.from(userOrgMemberships)
				.where(
					and(
						eq(userOrgMemberships.organizationId, org.id),
						eq(userOrgMemberships.userId, requester),
						eq(userOrgMemberships.status, 'active')
					)
				);
			const sent = await db
				.select({ type: notifications.type })
				.from(notifications)
				.where(eq(notifications.userId, requester));
			// A denied claim must not leave the requester managing the organization.
			expect(members).toHaveLength(final.status === 'approved' ? 1 : 0);
			expect(sent.map((row) => row.type)).toEqual([`organization_claim_${final.status}`]);
		} finally {
			await db.delete(organizations).where(eq(organizations.id, org.id));
			await db.delete(user).where(inArray(user.id, [requester, reviewer]));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'the reviewer who loses the race is told the stored decision, not success',
	async () => {
		const { db } = await import('$lib/server/db');
		const { organizationClaimRequests, organizations, user } =
			await import('$lib/server/db/schema');
		const { actions } = await import('../src/routes/admin/organizations/[id]/+page.server');
		const { eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [org] = await db
			.insert(organizations)
			.values({ name: 'Org ' + marker, slug: 'org-' + marker })
			.returning({ id: organizations.id });
		const [requester, first, second] = [
			crypto.randomUUID(),
			crypto.randomUUID(),
			crypto.randomUUID()
		];
		await db.insert(user).values(
			[requester, first, second].map((id) => ({
				id,
				name: 'Person',
				email: id + '@example.test',
				role: 'admin'
			}))
		);
		const review = (reviewerId: string, status: string, claimRequestId: string) =>
			actions.reviewClaim({
				locals: { user: { id: reviewerId, role: 'admin' } },
				params: { id: org.id },
				request: new Request('http://localhost/admin/organizations/x', {
					method: 'POST',
					body: new URLSearchParams({ claimRequestId, status })
				})
			} as never);
		try {
			const [claim] = await db
				.insert(organizationClaimRequests)
				.values({
					organizationId: org.id,
					requesterUserId: requester,
					requestedEmail: requester + '@example.test'
				})
				.returning({ id: organizationClaimRequests.id });
			const results = await Promise.all([
				review(first, 'approved', claim.id),
				review(second, 'denied', claim.id)
			]);
			const [stored] = await db
				.select({ status: organizationClaimRequests.status })
				.from(organizationClaimRequests)
				.where(eq(organizationClaimRequests.id, claim.id));
			const won = results.filter((result) => JSON.stringify(result) === '{"success":true}');
			const lost = results.filter((result) => (result as { status?: number }).status === 409);
			expect(won).toHaveLength(1);
			expect(lost).toHaveLength(1);
			expect((lost[0] as { data: { error: string } }).data.error).toContain(
				stored.status === 'denied' ? 'rejected' : stored.status
			);
		} finally {
			await db.delete(organizations).where(eq(organizations.id, org.id));
			await db.delete(user).where(inArray(user.id, [requester, first, second]));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'a claim cannot make a second owner, from a stale form or a parallel approval',
	async () => {
		const { db } = await import('$lib/server/db');
		const { organizationClaimRequests, organizations, user, userOrgMemberships } =
			await import('$lib/server/db/schema');
		const { createOrganizationClaimRequest, reviewOrganizationClaimRequest } =
			await import('$lib/server/organization-access');
		const { and, eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [owned, open] = await db
			.insert(organizations)
			.values([
				{ name: 'Owned ' + marker, slug: 'owned-' + marker },
				{ name: 'Open ' + marker, slug: 'open-' + marker }
			])
			.returning({ id: organizations.id });
		const people = Array.from({ length: 4 }, () => crypto.randomUUID());
		const [owner, late, first, second] = people;
		await db
			.insert(user)
			.values(people.map((id) => ({ id, name: 'Person', email: id + '@example.test' })));
		const claimOn = async (organizationId: string, requester: string) =>
			(
				await db
					.insert(organizationClaimRequests)
					.values({ organizationId, requesterUserId: requester, requestedEmail: 'x@example.test' })
					.returning({ id: organizationClaimRequests.id })
			)[0].id;
		const approve = (organizationId: string, claimRequestId: string) =>
			reviewOrganizationClaimRequest({
				claimRequestId,
				organizationId,
				reviewerId: owner,
				status: 'approved'
			});
		const owners = (organizationId: string) =>
			db
				.select({ userId: userOrgMemberships.userId })
				.from(userOrgMemberships)
				.where(
					and(
						eq(userOrgMemberships.organizationId, organizationId),
						eq(userOrgMemberships.role, 'owner'),
						eq(userOrgMemberships.status, 'active')
					)
				);
		try {
			await db.insert(userOrgMemberships).values({
				userId: owner,
				organizationId: owned.id,
				role: 'owner',
				status: 'active'
			});
			// A claim form opened before the page had an owner is submitted, then reviewed.
			await expect(
				createOrganizationClaimRequest({
					organizationId: owned.id,
					requesterUserId: late,
					requestedEmail: late + '@example.test'
				})
			).rejects.toThrow('already has an owner');
			const stale = await claimOn(owned.id, late);
			await expect(approve(owned.id, stale)).rejects.toThrow('already has an owner');
			// Staff see why, not a server error.
			await db.update(user).set({ role: 'admin' }).where(eq(user.id, owner));
			const { actions } = await import('../src/routes/admin/organizations/[id]/+page.server');
			const refused = await actions.reviewClaim({
				locals: { user: { id: owner, role: 'admin' } },
				params: { id: owned.id },
				request: new Request('http://localhost/admin/organizations/x', {
					method: 'POST',
					body: new URLSearchParams({ claimRequestId: stale, status: 'approved' })
				})
			} as never);
			expect(refused).toMatchObject({ status: 409 });
			expect(await owners(owned.id)).toEqual([{ userId: owner }]);

			// Two claims on an unowned page approved at once: only one becomes owner.
			const claims = [await claimOn(open.id, first), await claimOn(open.id, second)];
			const results = await Promise.allSettled(claims.map((id) => approve(open.id, id)));
			expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
			expect(await owners(open.id)).toHaveLength(1);
		} finally {
			await db.delete(organizations).where(inArray(organizations.id, [owned.id, open.id]));
			await db.delete(user).where(inArray(user.id, people));
		}
	}
);

// Review 4, H: a claim posted while an approval is committing must see the new owner.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'a claim posted during an approval does not land on the now-owned organization',
	async () => {
		const { db } = await import('$lib/server/db');
		const { organizationClaimRequests, organizations, user, userOrgMemberships } =
			await import('$lib/server/db/schema');
		const { createOrganizationClaimRequest } = await import('$lib/server/organization-access');
		const { eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [org] = await db
			.insert(organizations)
			.values({ name: 'Org ' + marker, slug: 'org-' + marker })
			.returning({ id: organizations.id });
		const [owner, late] = [crypto.randomUUID(), crypto.randomUUID()];
		await db
			.insert(user)
			.values([owner, late].map((id) => ({ id, name: 'Person', email: id + '@example.test' })));
		try {
			let release!: () => void;
			const held = new Promise<void>((resolve) => (release = resolve));
			let locked!: () => void;
			const isLocked = new Promise<void>((resolve) => (locked = resolve));
			// An approval holds the organization lock and has made its owner, not yet committed.
			const approval = db.transaction(async (tx) => {
				await tx
					.select({ id: organizations.id })
					.from(organizations)
					.where(eq(organizations.id, org.id))
					.for('update');
				await tx.insert(userOrgMemberships).values({
					userId: owner,
					organizationId: org.id,
					role: 'owner',
					status: 'active'
				});
				locked();
				await held;
			});
			await isLocked;
			const claim = createOrganizationClaimRequest({
				organizationId: org.id,
				requesterUserId: late,
				requestedEmail: late + '@example.test'
			});
			const settled = claim.then(
				() => 'created',
				(error: Error) => error.message
			);
			await new Promise((resolve) => setTimeout(resolve, 200));
			release();
			await approval;
			expect(await settled).toContain('Ask the owner');
			const pending = await db
				.select({ id: organizationClaimRequests.id })
				.from(organizationClaimRequests)
				.where(eq(organizationClaimRequests.organizationId, org.id));
			expect(pending).toHaveLength(0);
		} finally {
			await db.delete(organizations).where(eq(organizations.id, org.id));
			await db.delete(user).where(inArray(user.id, [owner, late]));
		}
	}
);
