import { afterAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';

// Invites must stop working once they are spent, revoked or the member is removed,
// and their tokens must never reach the team page.

const databaseUrl = process.env.DATABASE_URL;
const sql = postgres(databaseUrl ?? 'postgres://kb:kbdev@localhost:5432/kb', { max: 1 });
const orgIds: string[] = [];
const userIds: string[] = [];

afterAll(async () => {
	if (orgIds.length) await sql`delete from organizations where id in ${sql(orgIds)}`;
	if (userIds.length) await sql`delete from "user" where id in ${sql(userIds)}`;
	await sql.end({ timeout: 5 });
});

async function setup() {
	const { db } = await import('$lib/server/db');
	const { organizations, user, userOrgMemberships } = await import('$lib/server/db/schema');
	const ownerId = crypto.randomUUID();
	const memberId = crypto.randomUUID();
	const memberEmail = `${memberId}@example.test`;
	await db.insert(user).values([
		{ id: ownerId, name: 'Owner', email: `${ownerId}@example.test` },
		{ id: memberId, name: 'Member', email: memberEmail }
	]);
	userIds.push(ownerId, memberId);
	const [organization] = await db
		.insert(organizations)
		.values({ slug: crypto.randomUUID(), name: 'Invite org' })
		.returning();
	orgIds.push(organization.id);
	await db.insert(userOrgMemberships).values({
		userId: ownerId,
		organizationId: organization.id,
		role: 'owner',
		status: 'active'
	});
	return { ownerId, memberId, memberEmail, organization };
}

/** Another open invite to the same address. The site refuses to make one; older data has them. */
async function secondInvite(inviteId: string, role: string) {
	const [row] = await sql`insert into organization_invites (organization_id, email, role, token,
			invited_by_id, invitee_user_id, invitee_recorded, expires_at)
		select organization_id, email, ${role}, ${crypto.randomUUID()}, invited_by_id, invitee_user_id,
			invitee_recorded, expires_at
		from organization_invites where id = ${inviteId} returning id, token`;
	return row as { id: string; token: string };
}

async function membershipStatus(organizationId: string, userId: string) {
	const rows = await sql`select status from user_org_memberships
		where organization_id = ${organizationId} and user_id = ${userId}`;
	return rows[0]?.status ?? null;
}

describe.runIf(Boolean(databaseUrl))('organization invites', () => {
	it('cancels the removed member’s unused invites so they cannot rejoin', async () => {
		const access = await import('$lib/server/organization-access');
		const { ownerId, memberId, memberEmail, organization } = await setup();
		const first = await access.inviteOrganizationMember({
			organizationId: organization.id,
			email: memberEmail,
			role: 'editor',
			invitedById: ownerId
		});
		const spare = await secondInvite(first.id, 'admin');
		await access.acceptOrganizationInvite(first.token, memberId);
		expect(await membershipStatus(organization.id, memberId)).toBe('active');

		await access.revokeOrganizationMembership({
			organizationId: organization.id,
			memberUserId: memberId,
			reviewerRole: 'owner'
		});

		await expect(access.acceptOrganizationInvite(spare.token, memberId)).rejects.toThrow();
		expect(await membershipStatus(organization.id, memberId)).toBe('revoked');
	});

	// Review 2, P2-7: revocation cancels invites to the member's current email only, so one sent
	// to a former address could bring them back once that address was theirs again.
	it('refuses an invite issued before the member was removed, whatever its address', async () => {
		const access = await import('$lib/server/organization-access');
		const { ownerId, memberId, memberEmail, organization } = await setup();
		const first = await access.inviteOrganizationMember({
			organizationId: organization.id,
			email: memberEmail,
			role: 'editor',
			invitedById: ownerId
		});
		const spare = await secondInvite(first.id, 'admin');
		await access.acceptOrganizationInvite(first.token, memberId);

		const otherEmail = `other-${memberId}@example.test`;
		await sql`update "user" set email = ${otherEmail} where id = ${memberId}`;
		await access.revokeOrganizationMembership({
			organizationId: organization.id,
			memberUserId: memberId,
			reviewerRole: 'owner'
		});
		await sql`update "user" set email = ${memberEmail} where id = ${memberId}`;

		await expect(access.acceptOrganizationInvite(spare.token, memberId)).rejects.toThrow(
			/before this member was removed/
		);
		expect(await membershipStatus(organization.id, memberId)).toBe('revoked');

		// A new link after the removal still works.
		const fresh = await access.renewOrganizationInvite({
			organizationId: organization.id,
			inviteId: spare.id,
			invitedById: ownerId
		});
		await access.acceptOrganizationInvite(fresh.token, memberId);
		expect(await membershipStatus(organization.id, memberId)).toBe('active');
	});

	it('grants nothing when the invite is revoked while acceptance is in flight', async () => {
		const access = await import('$lib/server/organization-access');
		const { ownerId, memberId, memberEmail, organization } = await setup();
		const invite = await access.inviteOrganizationMember({
			organizationId: organization.id,
			email: memberEmail,
			role: 'editor',
			invitedById: ownerId
		});

		// Hold the invite row locked, start accepting, and revoke the invite before
		// releasing the lock. Acceptance must see the revocation, not its stale read.
		let release!: () => void;
		let markLocked!: () => void;
		const released = new Promise<void>((resolve) => (release = resolve));
		const locked = new Promise<void>((resolve) => (markLocked = resolve));
		const locker = sql.begin(async (tx) => {
			await tx.unsafe('select id from organization_invites where id = $1 for update', [invite.id]);
			markLocked();
			await released;
			await tx.unsafe('update organization_invites set revoked_at = now() where id = $1', [
				invite.id
			]);
		});
		await locked;
		const accepting = access.acceptOrganizationInvite(invite.token, memberId).then(
			() => 'accepted',
			(err: Error) => err.message
		);

		const probe = postgres(databaseUrl!, { max: 1 });
		try {
			for (let attempt = 0; attempt < 100; attempt++) {
				const [{ waiting }] = await probe`select count(*)::int as waiting from pg_stat_activity
					where wait_event_type = 'Lock' and query ilike '%organization_invites%'`;
				if (waiting > 0) break;
				await new Promise((resolve) => setTimeout(resolve, 50));
				if (attempt === 99) throw new Error('acceptance never waited on the invite lock');
			}
		} finally {
			await probe.end({ timeout: 5 });
		}
		release();
		await locker;

		expect(await accepting).not.toBe('accepted');
		expect(await membershipStatus(organization.id, memberId)).toBeNull();
	});

	it('the invite form refuses a non-email, yourself, a member and a waiting invite', async () => {
		const { actions } = await import('../src/routes/orgs/[slug]/team/+page.server');
		const { ownerId, memberEmail, organization } = await setup();
		const invite = async (email: string) => {
			const body = new FormData();
			body.set('email', email);
			return (await actions.invite({
				locals: { user: { id: ownerId, email: `${ownerId}@example.test` } },
				params: { slug: organization.slug },
				request: new Request('http://kb.test/team', { method: 'POST', body }),
				url: new URL('http://kb.test/team')
			} as never)) as { status?: number; data?: { error: string }; inviteLink?: string };
		};
		const count = async () =>
			(
				await sql`select count(*)::int as n from organization_invites
					where organization_id = ${organization.id}`
			)[0].n;

		expect((await invite('not an email')).data?.error).toMatch(/full email address/);
		expect((await invite(`${ownerId}@EXAMPLE.test`)).data?.error).toBe(
			'You are already on this team.'
		);
		expect(await count()).toBe(0);

		expect((await invite(memberEmail)).inviteLink).toContain('/org-invites/');
		expect((await invite(memberEmail.toUpperCase())).data?.error).toMatch(/already has an invite/);
		expect(await count()).toBe(1);

		await sql`insert into user_org_memberships (user_id, organization_id, role, status)
			select id, ${organization.id}, 'editor', 'active' from "user" where email = ${memberEmail}`;
		await sql`update organization_invites set accepted_at = now()
			where organization_id = ${organization.id}`;
		expect((await invite(memberEmail)).data?.error).toBe('That person is already on this team.');
		expect(await count()).toBe(1);
	});

	it('the invite form reads stored addresses the way invites do', async () => {
		const { actions } = await import('../src/routes/orgs/[slug]/team/+page.server');
		const { ownerId, organization } = await setup();
		const invite = async (email: string) => {
			const body = new FormData();
			body.set('email', email);
			return (await actions.invite({
				locals: { user: { id: ownerId, email: `${ownerId}@example.test` } },
				params: { slug: organization.slug },
				request: new Request('http://kb.test/team', { method: 'POST', body }),
				url: new URL('http://kb.test/team')
			} as never)) as { data?: { error: string }; inviteLink?: string };
		};
		// The old site, which shares the database, stored addresses as typed.
		const waiting = `${crypto.randomUUID()}@example.test`;
		await sql`insert into organization_invites
			(organization_id, email, role, token, invited_by_id, expires_at)
			values (${organization.id}, ${`  ${waiting.toUpperCase()} `}, 'editor',
				${crypto.randomUUID()}, ${ownerId}, now() + interval '1 day')`;
		const memberId = crypto.randomUUID();
		const member = `${memberId}@example.test`;
		await sql`insert into "user" (id, name, email) values (${memberId}, 'Old', ${` ${member.toUpperCase()}`})`;
		userIds.push(memberId);
		await sql`insert into user_org_memberships (user_id, organization_id, role, status)
			values (${memberId}, ${organization.id}, 'editor', 'active')`;

		expect((await invite(waiting)).data?.error).toMatch(/already has an invite/);
		expect((await invite(member)).data?.error).toBe('That person is already on this team.');
	});

	it('does not send invite tokens to the team page', async () => {
		const access = await import('$lib/server/organization-access');
		const { load } = await import('../src/routes/orgs/[slug]/team/+page.server');
		const { ownerId, memberEmail, organization } = await setup();
		const invite = await access.inviteOrganizationMember({
			organizationId: organization.id,
			email: memberEmail,
			role: 'editor',
			invitedById: ownerId
		});

		const data = (await load({
			locals: { user: { id: ownerId } },
			params: { slug: organization.slug }
		} as never)) as { invites: Array<{ email: string }> };

		expect(data.invites.map((row) => row.email)).toEqual([memberEmail]);
		expect(JSON.stringify(data)).not.toContain(invite.token);
	});

	async function teamAction(
		name: 'renewInvite' | 'cancelInvite',
		userId: string,
		slug: string,
		inviteId: string
	) {
		const { actions } = await import('../src/routes/orgs/[slug]/team/+page.server');
		const body = new FormData();
		body.set('inviteId', inviteId);
		return (await actions[name]({
			locals: { user: { id: userId } },
			params: { slug },
			request: new Request('http://kb.test/team', { method: 'POST', body }),
			url: new URL('http://kb.test/team')
		} as never)) as { status?: number; data?: { error: string }; inviteLink?: string };
	}

	it('a new link ends the old one, also for an expired invite, and keeps the role', async () => {
		const access = await import('$lib/server/organization-access');
		const { ownerId, memberId, memberEmail, organization } = await setup();
		const old = await access.inviteOrganizationMember({
			organizationId: organization.id,
			email: memberEmail,
			role: 'admin',
			invitedById: ownerId
		});
		await sql`update organization_invites set expires_at = now() - interval '1 hour'
			where id = ${old.id}`;
		expect(await access.listOrganizationInvites(organization.id)).toMatchObject([
			{ id: old.id, expired: true }
		]);

		// Two people choose New link at once: one link comes out of it.
		const answers = await Promise.all(
			[1, 2].map(() => teamAction('renewInvite', ownerId, organization.slug, old.id))
		);
		const links = answers.flatMap(({ inviteLink }) => inviteLink ?? []);
		expect(links).toHaveLength(1);
		expect(answers.find(({ inviteLink }) => !inviteLink)).toMatchObject({ status: 409 });
		const open = await access.listOrganizationInvites(organization.id);
		expect(open).toMatchObject([{ email: memberEmail, role: 'admin', expired: false }]);

		const again = await teamAction('renewInvite', ownerId, organization.slug, open[0].id);
		expect(await acceptFails(links[0].split('/').at(-1)!, memberId)).toMatch(/revoked/);
		expect(await acceptFails(again.inviteLink!.split('/').at(-1)!, memberId)).toBeNull();

		// Accepted since the page was opened: nothing changes.
		const [spent] = await sql`select id from organization_invites
			where organization_id = ${organization.id} and accepted_at is not null`;
		for (const name of ['renewInvite', 'cancelInvite'] as const)
			expect(await teamAction(name, ownerId, organization.slug, spent.id)).toMatchObject({
				status: 409
			});
		expect(await membershipStatus(organization.id, memberId)).toBe('active');
	});

	it('inviting an address again clears its expired invite, and is refused while one works', async () => {
		const access = await import('$lib/server/organization-access');
		const { ownerId, memberEmail, organization } = await setup();
		const make = () =>
			access.inviteOrganizationMember({
				organizationId: organization.id,
				email: memberEmail,
				role: 'editor',
				invitedById: ownerId
			});
		const first = await make();
		await expect(make()).rejects.toThrow(/already has an invite waiting/);
		await sql`update organization_invites set expires_at = now() where id = ${first.id}`;
		// Sent twice and renewed at once: one link that works comes out of it.
		const made = await Promise.allSettled([
			make(),
			access.renewOrganizationInvite({
				organizationId: organization.id,
				inviteId: first.id,
				invitedById: ownerId
			}),
			make()
		]);
		const links = made.flatMap((answer) =>
			answer.status === 'fulfilled' ? [answer.value.id] : []
		);
		expect(links).toHaveLength(1);
		const open = await access.listOrganizationInvites(organization.id);
		expect(open.map(({ id }) => id)).toEqual(links);
	});

	it('an owner removed while an invite change waits cannot finish it', async () => {
		const access = await import('$lib/server/organization-access');
		const { ownerId, memberEmail, organization } = await setup();
		const invite = await access.inviteOrganizationMember({
			organizationId: organization.id,
			email: memberEmail,
			role: 'editor',
			invitedById: ownerId
		});
		const target = { organizationId: organization.id, inviteId: invite.id };
		let changes: Promise<PromiseSettledResult<unknown>[]> | undefined;
		// The route has already let the owner through; their role changes before the write.
		await sql.begin(async (tx) => {
			await tx.unsafe(
				`update user_org_memberships set role = 'editor' where organization_id = $1 and user_id = $2`,
				[organization.id, ownerId]
			);
			changes = Promise.allSettled([
				access.renewOrganizationInvite({ ...target, invitedById: ownerId }),
				access.cancelOrganizationInvite({ ...target, cancelledById: ownerId }),
				access.inviteOrganizationMember({
					organizationId: organization.id,
					email: `${crypto.randomUUID()}@example.test`,
					role: 'editor',
					invitedById: ownerId
				})
			]);
			const probe = postgres(databaseUrl!, { max: 1 });
			try {
				await expect
					.poll(
						async () =>
							(
								await probe`select count(*)::int as n from pg_stat_activity
									where datname = current_database() and wait_event_type = 'Lock'
										and query ilike '%user_org_memberships%for share%'`
							)[0].n,
						{ timeout: 5000 }
					)
					.toBe(3);
			} finally {
				await probe.end({ timeout: 5 });
			}
		});
		for (const change of await changes!)
			expect(change).toMatchObject({
				status: 'rejected',
				reason: { message: 'Only organization owners can change invites' }
			});
		const open = await access.listOrganizationInvites(organization.id);
		expect(open.map(({ id }) => id)).toEqual([invite.id]);
	});

	it('only an owner of the same organization can cancel or renew an invite', async () => {
		const access = await import('$lib/server/organization-access');
		const { ownerId, memberId, memberEmail, organization } = await setup();
		const other = await setup();
		const invite = await access.inviteOrganizationMember({
			organizationId: organization.id,
			email: memberEmail,
			role: 'editor',
			invitedById: ownerId
		});
		await sql`insert into user_org_memberships (user_id, organization_id, role, status)
			values (${other.memberId}, ${organization.id}, 'admin', 'active')`;
		for (const name of ['renewInvite', 'cancelInvite'] as const) {
			expect(await teamAction(name, other.memberId, organization.slug, invite.id)).toMatchObject({
				status: 403
			});
			expect(
				await teamAction(name, other.ownerId, other.organization.slug, invite.id)
			).toMatchObject({ status: 409 });
			expect(await teamAction(name, ownerId, organization.slug, 'x')).toMatchObject({
				status: 400
			});
		}
		expect(await access.listOrganizationInvites(organization.id)).toHaveLength(1);

		await teamAction('cancelInvite', ownerId, organization.slug, invite.id);
		expect(await access.listOrganizationInvites(organization.id)).toHaveLength(0);
		expect(await acceptFails(invite.token, memberId)).toMatch(/revoked/);
	});

	// Review 3, P2-5: a fresh invite reactivated the membership and cleared the removal cutoff,
	// so an older owner invite to a former address worked again; two live invites to one address
	// could both be accepted, the second overwriting the role.
	async function acceptFails(token: string, memberId: string) {
		const access = await import('$lib/server/organization-access');
		return access.acceptOrganizationInvite(token, memberId).then(
			() => null,
			(error: Error) => error.message
		);
	}

	// Review 4, F: an invite carries its issuer's authority. Removing an owner cancels the invites
	// they sent, and acceptance checks the issuer is still an owner.
	it('cancels the invites a removed owner sent', async () => {
		const access = await import('$lib/server/organization-access');
		const { db } = await import('$lib/server/db');
		const { user, userOrgMemberships } = await import('$lib/server/db/schema');
		const { memberId, memberEmail, organization } = await setup();
		const issuerId = crypto.randomUUID();
		await db
			.insert(user)
			.values({ id: issuerId, name: 'Issuer', email: `${issuerId}@example.test` });
		userIds.push(issuerId);
		await db.insert(userOrgMemberships).values({
			userId: issuerId,
			organizationId: organization.id,
			role: 'owner',
			status: 'active'
		});
		const invite = await access.inviteOrganizationMember({
			organizationId: organization.id,
			email: memberEmail,
			role: 'owner',
			invitedById: issuerId
		});
		await access.revokeOrganizationMembership({
			organizationId: organization.id,
			memberUserId: issuerId,
			reviewerRole: 'owner'
		});
		const [row] = await sql`select revoked_at from organization_invites where id = ${invite.id}`;
		expect(row.revoked_at).not.toBeNull();
		await expect(access.acceptOrganizationInvite(invite.token, memberId)).rejects.toThrow();
		expect(await membershipStatus(organization.id, memberId)).toBeNull();
	});

	it('refuses an invite whose issuer is no longer an owner', async () => {
		const access = await import('$lib/server/organization-access');
		const { ownerId, memberId, memberEmail, organization } = await setup();
		const invite = await access.inviteOrganizationMember({
			organizationId: organization.id,
			email: memberEmail,
			role: 'owner',
			invitedById: ownerId
		});
		// Demoted without the removal path, so only the acceptance check stands in the way.
		await sql`update user_org_memberships set role = 'editor'
			where organization_id = ${organization.id} and user_id = ${ownerId}`;
		await expect(access.acceptOrganizationInvite(invite.token, memberId)).rejects.toThrow(
			'can no longer add teammates'
		);
		await sql`update user_org_memberships set role = 'owner'
			where organization_id = ${organization.id} and user_id = ${ownerId}`;
		// The same invite works while the issuer is an owner, and not once they have left.
		await sql`update organization_invites set invited_by_id = null where id = ${invite.id}`;
		await expect(access.acceptOrganizationInvite(invite.token, memberId)).rejects.toThrow(
			'can no longer add teammates'
		);
		await sql`update organization_invites set invited_by_id = ${ownerId} where id = ${invite.id}`;
		await access.acceptOrganizationInvite(invite.token, memberId);
		expect(await membershipStatus(organization.id, memberId)).toBe('active');
	});

	it('refuses an older invite after the member is back on the team', async () => {
		const access = await import('$lib/server/organization-access');
		const { ownerId, memberId, memberEmail, organization } = await setup();
		const make = (email: string) =>
			access.inviteOrganizationMember({
				organizationId: organization.id,
				email,
				role: 'editor',
				invitedById: ownerId
			});
		const joined = await make(memberEmail);
		const oldOwner = await secondInvite(joined.id, 'owner');
		await access.acceptOrganizationInvite(joined.token, memberId);
		const currentEmail = `current-${memberId}@example.test`;
		await sql`update "user" set email = ${currentEmail} where id = ${memberId}`;
		await access.revokeOrganizationMembership({
			organizationId: organization.id,
			memberUserId: memberId,
			reviewerRole: 'owner'
		});
		const back = await make(currentEmail);
		await access.acceptOrganizationInvite(back.token, memberId);
		await sql`update "user" set email = ${memberEmail} where id = ${memberId}`;

		expect(await acceptFails(oldOwner.token, memberId)).toMatch(/already on this team/);
		const [row] = await sql`select role from user_org_memberships
			where organization_id = ${organization.id} and user_id = ${memberId}`;
		expect(row.role).toBe('editor');
	});

	it('lets only one of two live invites to one address be accepted', async () => {
		const access = await import('$lib/server/organization-access');
		const { ownerId, memberId, memberEmail, organization } = await setup();
		const admin = await access.inviteOrganizationMember({
			organizationId: organization.id,
			email: memberEmail,
			role: 'admin',
			invitedById: ownerId
		});
		const editor = await secondInvite(admin.id, 'editor');
		await access.acceptOrganizationInvite(admin.token, memberId);
		expect(await acceptFails(editor.token, memberId)).toMatch(/already on this team/);
		const [row] = await sql`select role from user_org_memberships
			where organization_id = ${organization.id} and user_id = ${memberId}`;
		expect(row.role).toBe('admin');

		// Both accepted at once: one joins, the other gets the same refusal, not a database error.
		const other = await setup();
		const one = await access.inviteOrganizationMember({
			organizationId: other.organization.id,
			email: other.memberEmail,
			role: 'admin',
			invitedById: other.ownerId
		});
		const pair = [one, await secondInvite(one.id, 'editor')];
		const results = await Promise.all(
			pair.map((invite) => acceptFails(invite.token, other.memberId))
		);
		expect(results.filter((result) => result === null)).toHaveLength(1);
		expect(results.filter((result) => result !== null)).toEqual([
			expect.stringMatching(/already on this team/)
		]);
	});
});
