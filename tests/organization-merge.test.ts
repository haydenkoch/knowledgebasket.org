import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'moves members, follows, claims, invites and listings to the kept organization',
	async () => {
		const { db } = await import('$lib/server/db');
		const {
			events,
			organizationClaimRequests,
			organizationInvites,
			organizations,
			orgFollows,
			user,
			userOrgMemberships
		} = await import('$lib/server/db/schema');
		const { mergeOrganizations } = await import('$lib/server/organizations');
		const { eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [keeper, duplicate] = await db
			.insert(organizations)
			.values([
				{ name: 'Keeper ' + marker, slug: 'keeper-' + marker },
				{ name: 'Duplicate ' + marker, slug: 'duplicate-' + marker }
			])
			.returning({ id: organizations.id });
		const [onlyDuplicate, both] = [crypto.randomUUID(), crypto.randomUUID()];
		await db.insert(user).values([
			{ id: onlyDuplicate, name: 'Member', email: onlyDuplicate + '@example.test' },
			{ id: both, name: 'Both', email: both + '@example.test' }
		]);
		try {
			await db.insert(userOrgMemberships).values([
				{ userId: onlyDuplicate, organizationId: duplicate.id, role: 'owner' },
				{ userId: both, organizationId: keeper.id },
				{ userId: both, organizationId: duplicate.id }
			]);
			await db.insert(orgFollows).values([
				{ userId: onlyDuplicate, organizationId: duplicate.id },
				{ userId: both, organizationId: keeper.id },
				{ userId: both, organizationId: duplicate.id }
			]);
			await db.insert(organizationClaimRequests).values({
				organizationId: duplicate.id,
				requesterUserId: onlyDuplicate,
				requestedEmail: onlyDuplicate + '@example.test'
			});
			await db.insert(organizationInvites).values({
				organizationId: duplicate.id,
				email: 'invitee-' + marker + '@example.test',
				token: marker,
				expiresAt: new Date(Date.now() + 86_400_000)
			});
			await db.insert(events).values({
				title: 'Listing ' + marker,
				slug: 'listing-' + marker,
				organizationId: duplicate.id
			});

			await mergeOrganizations(keeper.id, [duplicate.id]);

			const memberships = await db
				.select({ userId: userOrgMemberships.userId, role: userOrgMemberships.role })
				.from(userOrgMemberships)
				.where(eq(userOrgMemberships.organizationId, keeper.id));
			expect(memberships.map((row) => row.userId).sort()).toEqual([onlyDuplicate, both].sort());
			expect(memberships.find((row) => row.userId === onlyDuplicate)?.role).toBe('owner');
			const follows = await db
				.select({ userId: orgFollows.userId })
				.from(orgFollows)
				.where(eq(orgFollows.organizationId, keeper.id));
			expect(follows.map((row) => row.userId).sort()).toEqual([onlyDuplicate, both].sort());
			const claims = await db
				.select({ id: organizationClaimRequests.id })
				.from(organizationClaimRequests)
				.where(eq(organizationClaimRequests.organizationId, keeper.id));
			expect(claims).toHaveLength(1);
			const invites = await db
				.select({ id: organizationInvites.id })
				.from(organizationInvites)
				.where(eq(organizationInvites.organizationId, keeper.id));
			expect(invites).toHaveLength(1);
			const [listing] = await db
				.select({ organizationId: events.organizationId })
				.from(events)
				.where(eq(events.slug, 'listing-' + marker));
			expect(listing?.organizationId).toBe(keeper.id);
			const remaining = await db
				.select({ id: organizations.id })
				.from(organizations)
				.where(eq(organizations.id, duplicate.id));
			expect(remaining).toHaveLength(0);
		} finally {
			await db.delete(events).where(eq(events.slug, 'listing-' + marker));
			await db.delete(organizations).where(inArray(organizations.id, [keeper.id, duplicate.id]));
			await db.delete(user).where(inArray(user.id, [onlyDuplicate, both]));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'someone in both organizations keeps the higher role, and a removal stays a removal',
	async () => {
		const { db } = await import('$lib/server/db');
		const { organizations, user, userOrgMemberships } = await import('$lib/server/db/schema');
		const { mergeOrganizations } = await import('$lib/server/organizations');
		const { eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const orgs = await db
			.insert(organizations)
			.values(['Kept', 'One', 'Two'].map((name) => ({ name, slug: `${name}-${marker}` })))
			.returning({ id: organizations.id });
		// [kept organization, first merged, second merged] and what is left.
		const cases: Record<string, [(string | null)[], string]> = {
			raised: [['editor', 'owner', null], 'owner active'],
			toAdmin: [['editor', 'admin', null], 'admin active'],
			neverLowered: [['owner', 'editor', 'admin'], 'owner active'],
			acrossBoth: [[null, 'editor', 'admin'], 'admin active'],
			best: [['editor', 'owner', 'admin'], 'owner active'],
			removedHere: [['editor revoked', 'owner', null], 'editor revoked'],
			removedThere: [['editor', 'owner revoked', null], 'editor active']
		};
		const people = Object.keys(cases).map((name) => ({ id: `${name}-${marker}`, name }));
		await db
			.insert(user)
			.values(people.map((row) => ({ ...row, email: `${row.id}@example.test` })));
		try {
			await db.insert(userOrgMemberships).values(
				people.flatMap(({ id, name }) =>
					cases[name][0].flatMap((entry, i) => {
						if (!entry) return [];
						const [role, status = 'active'] = entry.split(' ');
						return { userId: id, organizationId: orgs[i].id, role, status };
					})
				)
			);
			await mergeOrganizations(orgs[0].id, [orgs[1].id, orgs[2].id]);
			const left = await db
				.select()
				.from(userOrgMemberships)
				.where(eq(userOrgMemberships.organizationId, orgs[0].id));
			expect(
				Object.fromEntries(
					left.map((row) => [row.userId.split('-')[0], `${row.role} ${row.status}`])
				)
			).toEqual(Object.fromEntries(Object.entries(cases).map(([name, [, end]]) => [name, end])));
		} finally {
			await db.delete(organizations).where(
				inArray(
					organizations.id,
					orgs.map(({ id }) => id)
				)
			);
			await db.delete(user).where(
				inArray(
					user.id,
					people.map(({ id }) => id)
				)
			);
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'a removal that commits during the merge does not pass its role on',
	async () => {
		const { db } = await import('$lib/server/db');
		const { organizations, user, userOrgMemberships } = await import('$lib/server/db/schema');
		const { mergeOrganizations } = await import('$lib/server/organizations');
		const { and, eq, inArray, sql } = await import('drizzle-orm');
		const id = crypto.randomUUID();
		const [kept, merged] = await db
			.insert(organizations)
			.values(['Kept', 'Merged'].map((name) => ({ name, slug: `${name}-${id}` })))
			.returning({ id: organizations.id });
		await db.insert(user).values({ id, name: 'Removed', email: `${id}@example.test` });
		try {
			await db.insert(userOrgMemberships).values([
				{ userId: id, organizationId: kept.id, role: 'editor', status: 'active' },
				{ userId: id, organizationId: merged.id, role: 'owner', status: 'active' }
			]);
			let merging: Promise<unknown> | undefined;
			await db.transaction(async (tx) => {
				await tx
					.update(userOrgMemberships)
					.set({ status: 'revoked', revokedAt: new Date() })
					.where(
						and(eq(userOrgMemberships.userId, id), eq(userOrgMemberships.organizationId, merged.id))
					);
				merging = mergeOrganizations(kept.id, [merged.id]);
				await expect
					.poll(
						async () => {
							const [row] = await db.execute(sql`select count(*)::int as n from pg_stat_activity
								where datname = current_database() and wait_event_type = 'Lock'
									and query ilike '%user_org_memberships%'`);
							return row.n;
						},
						{ timeout: 5000 }
					)
					.toBe(1);
			});
			await merging;
			expect(
				await db.select().from(userOrgMemberships).where(eq(userOrgMemberships.userId, id))
			).toMatchObject([{ organizationId: kept.id, role: 'editor', status: 'active' }]);
		} finally {
			await db.delete(organizations).where(inArray(organizations.id, [kept.id, merged.id]));
			await db.delete(user).where(eq(user.id, id));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'an organization cannot be merged into itself',
	async () => {
		const { db } = await import('$lib/server/db');
		const { organizations } = await import('$lib/server/db/schema');
		const { eq } = await import('drizzle-orm');
		const { actions } = await import('../src/routes/admin/organizations/[id]/+page.server');
		const marker = crypto.randomUUID();
		const [org] = await db
			.insert(organizations)
			.values({ name: 'Self ' + marker, slug: 'self-' + marker })
			.returning({ id: organizations.id });
		try {
			const body = new FormData();
			body.append('mergeId', org.id);
			const result = await actions.mergeOrganizations({
				params: { id: org.id },
				request: new Request('http://kb.test/admin/organizations/' + org.id, {
					method: 'POST',
					body
				}),
				locals: { user: { id: 'admin-1', role: 'admin' } }
			} as never);
			expect(result).toMatchObject({
				status: 400,
				data: { error: 'An organization cannot be merged into itself' }
			});
			expect(
				await db.select().from(organizations).where(eq(organizations.id, org.id))
			).toHaveLength(1);
		} finally {
			await db.delete(organizations).where(eq(organizations.id, org.id));
		}
	}
);
