import { afterAll, describe, expect, it, vi } from 'vitest';
import postgres from 'postgres';

// An invite names an address. Once the address leaves the account that held it when
// the invite was sent, nobody who takes the address over may accept that invite.

const mail = vi.hoisted(() => ({ sent: [] as { to: string; html: string }[] }));
vi.mock('$app/server', () => ({ getRequestEvent: () => undefined }));
vi.mock('$lib/server/email', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/email')>()),
	emailDeliveryConfigured: () => true,
	sendMail: async (message: { to: string; html: string }) => {
		mail.sent.push(message);
	}
}));

const databaseUrl = process.env.DATABASE_URL;
const sql = postgres(databaseUrl ?? 'postgres://kb:kbdev@localhost:5432/kb', { max: 1 });
const password = 'reuse-test-password-123';
const orgIds: string[] = [];
const userIds: string[] = [];

afterAll(async () => {
	if (orgIds.length) await sql`delete from organizations where id in ${sql(orgIds)}`;
	if (userIds.length) await sql`delete from "user" where id in ${sql(userIds)}`;
	await sql.end({ timeout: 5 });
});

const address = () => `reuse-${crypto.randomUUID()}@example.test`;

/** A verified account, signed in. */
async function account(role = 'contributor') {
	const { auth } = await import('$lib/server/auth');
	const email = address();
	const { user } = await auth.api.signUpEmail({ body: { email, password, name: 'Reuse' } });
	userIds.push(user.id);
	await sql`update "user" set email_verified = true, role = ${role} where id = ${user.id}`;
	const response = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
	const cookie = response.headers
		.getSetCookie()
		.map((part) => part.split(';')[0])
		.join('; ');
	return { id: user.id, email, headers: new Headers({ cookie }) };
}

/** An organization whose owner invites `email`, plus an invite to someone else. */
async function invited(email: string) {
	const access = await import('$lib/server/organization-access');
	const ownerId = crypto.randomUUID();
	await sql`insert into "user" (id, name, email) values (${ownerId}, 'Owner', ${address()})`;
	userIds.push(ownerId);
	const [org] = await sql`insert into organizations (slug, name)
		values (${crypto.randomUUID()}, 'Reuse org') returning id`;
	orgIds.push(org.id);
	await sql`insert into user_org_memberships (user_id, organization_id, role, status)
		values (${ownerId}, ${org.id}, 'owner', 'active')`;
	const invite = (to: string) =>
		access.inviteOrganizationMember({
			organizationId: org.id,
			email: to,
			role: 'editor',
			invitedById: ownerId
		});
	return { mine: await invite(email), other: await invite(address()), invite, orgId: org.id };
}

async function isOpen(token: string) {
	const [row] = await sql`select revoked_at, accepted_at from organization_invites
		where token = ${token}`;
	return row.revoked_at === null && row.accepted_at === null;
}

/** Someone else signs up with the freed address and tries the old invite. */
async function newcomerAccepts(email: string, token: string) {
	const { acceptOrganizationInvite } = await import('$lib/server/organization-access');
	const id = crypto.randomUUID();
	await sql`insert into "user" (id, name, email, email_verified)
		values (${id}, 'Newcomer', ${email}, true)`;
	userIds.push(id);
	return acceptOrganizationInvite(token, id);
}

function link(to: string) {
	const message = mail.sent.findLast((sent) => sent.to === to);
	const url = message?.html.match(/href="([^"]+)"/)?.[1].replace(/&amp;/g, '&');
	if (!url) throw new Error('No link was mailed');
	return url;
}

describe.runIf(Boolean(databaseUrl))('invites to an address that leaves its account', () => {
	it('an email change confirmed through both links cancels them', async () => {
		const { auth } = await import('$lib/server/auth');
		const member = await account();
		const { mine, other } = await invited(member.email);
		const next = address();

		await auth.api.changeEmail({ body: { newEmail: next }, headers: member.headers });
		await auth.handler(new Request(link(member.email)));
		// The first link only mails the new address; the address has not left yet.
		expect(await isOpen(mine.token)).toBe(true);
		const done = await auth.handler(new Request(link(next)));

		expect(done.status).toBeLessThan(400);
		const [row] = await sql`select email from "user" where id = ${member.id}`;
		expect(row.email).toBe(next);
		expect(await isOpen(mine.token)).toBe(false);
		expect(await isOpen(other.token)).toBe(true);
		await expect(newcomerAccepts(member.email, mine.token)).rejects.toThrow();
	});

	it('an admin changing the email cancels them', async () => {
		const { auth } = await import('$lib/server/auth');
		const admin = await account('admin');
		const member = await account();
		const { mine, other } = await invited(member.email);

		await auth.api.adminUpdateUser({
			body: { userId: member.id, data: { email: address() } },
			headers: admin.headers
		});

		expect(await isOpen(mine.token)).toBe(false);
		expect(await isOpen(other.token)).toBe(true);
		await expect(newcomerAccepts(member.email, mine.token)).rejects.toThrow();
	});

	it('an admin removing the account cancels them', async () => {
		const { auth } = await import('$lib/server/auth');
		const admin = await account('admin');
		const member = await account();
		const { mine, other } = await invited(member.email);

		await auth.api.removeUser({ body: { userId: member.id }, headers: admin.headers });

		expect(await isOpen(mine.token)).toBe(false);
		expect(await isOpen(other.token)).toBe(true);
		await expect(newcomerAccepts(member.email, mine.token)).rejects.toThrow();
	});

	it('keeps Better Auth checking its schema, and sign-in and email changes still work', async () => {
		const { auth } = await import('$lib/server/auth');
		const { checkSchema } = await auth.$context;
		expect(checkSchema).toBeTypeOf('function');
		// Returns nothing once a clean result is cached, a promise before; throws on drift.
		await checkSchema!();

		const member = await account(); // signs up and signs in
		const session = await auth.api.getSession({ headers: member.headers });
		expect(session?.user.id).toBe(member.id);
		const next = address();
		await auth.api.changeEmail({ body: { newEmail: next }, headers: member.headers });
		await auth.handler(new Request(link(member.email)));
		const done = await auth.handler(new Request(link(next)));
		expect(done.status).toBeLessThan(400);
		const [row] = await sql`select email from "user" where id = ${member.id}`;
		expect(row.email).toBe(next);
	});

	it('a new account confirms its address through the mailed link, once or twice', async () => {
		const { auth } = await import('$lib/server/auth');
		const email = address();
		const { user } = await auth.api.signUpEmail({ body: { email, password, name: 'New' } });
		userIds.push(user.id);
		const { mine } = await invited(email);

		for (let visit = 0; visit < 2; visit += 1) {
			const opened = await auth.handler(new Request(link(email)));
			expect(opened.status).toBeLessThan(400);
			const [row] = await sql`select email, email_verified from "user" where id = ${user.id}`;
			expect(row).toEqual({ email, email_verified: true });
		}
		// Confirming is not a change of address, so the invite sent to it stays open.
		expect(await isOpen(mine.token)).toBe(true);
	});

	it('refuses an email write it cannot tie to an account, and leaves other writes alone', async () => {
		const { auth } = await import('$lib/server/auth');
		const member = await account();
		const { internalAdapter } = await auth.$context;

		await expect(internalAdapter.updateUser(member.id, { email: address() })).rejects.toThrow();
		await internalAdapter.updateUser(member.id, { name: 'Renamed' });

		const [row] = await sql`select email, name from "user" where id = ${member.id}`;
		expect(row).toEqual({ email: member.email, name: 'Renamed' });
	});
});

/** The final link of an email change from `member` to `to`, mailed but not yet followed. */
async function changeLink(member: Awaited<ReturnType<typeof account>>, to: string) {
	const { auth } = await import('$lib/server/auth');
	await auth.api.changeEmail({ body: { newEmail: to }, headers: member.headers });
	await auth.handler(new Request(link(member.email)));
	return link(to);
}

/**
 * Runs `statement` in a transaction on its own connection and keeps it open, holding whatever
 * row locks it took, until `release`. Returns that connection's backend pid.
 */
async function hold(statement: (tx: postgres.TransactionSql) => Promise<unknown>) {
	const client = postgres(databaseUrl!, { max: 1 });
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	const started = Promise.withResolvers<number>();
	const done = client
		.begin(async (tx) => {
			await statement(tx);
			const [{ pid }] = await tx.unsafe('select pg_backend_pid() as pid');
			started.resolve(pid);
			await gate;
		})
		.catch(started.reject);
	const pid = await started.promise;
	return {
		pid,
		release: async () => {
			release();
			await done;
			await client.end({ timeout: 5 });
		}
	};
}

/** Waits until `count` backends wait, directly or through one another, on backend `root`. */
async function blockedBehind(root: number, count: number, settled?: () => boolean) {
	for (let attempt = 0; attempt < 200; attempt += 1) {
		const waiting = new Set<number>([root]);
		for (let grew = true; grew; ) {
			grew = false;
			const rows = await sql`select pid from pg_stat_activity
				where pg_blocking_pids(pid) && ${sql.array([...waiting])}::int[]`;
			for (const { pid } of rows)
				if (!waiting.has(pid)) {
					waiting.add(pid);
					grew = true;
				}
		}
		if (waiting.size - 1 >= count || settled?.()) return;
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
	throw new Error(`Fewer than ${count} backends waited`);
}

/** Resolves with what `run` returned or threw, so a refusal can be asserted after the race. */
function settle<T>(run: Promise<T>) {
	const state = { done: false };
	const result = run.then(
		(value) => ({ ok: true as const, value }),
		(error: unknown) => ({ ok: false as const, error })
	);
	void result.then(() => (state.done = true));
	return Object.assign(result, { state });
}

/** A change-email link signed the way Better Auth signs one, for an account Better Auth can't sign in. */
async function signedChangeLink(userId: string, from: string, to: string) {
	const { auth } = await import('$lib/server/auth');
	const { secret } = await auth.$context;
	const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
	const now = Math.floor(Date.now() / 1000);
	const unsigned = `${part({ alg: 'HS256' })}.${part({
		email: from,
		updateTo: to,
		userId,
		requestType: 'change-email-verification',
		iat: now,
		exp: now + 3600
	})}`;
	const key = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(secret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign']
	);
	const signature = Buffer.from(
		await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(unsigned))
	).toString('base64url');
	const mailed = mail.sent.at(-1)?.html.match(/href="([^"]+)"/)?.[1];
	if (!mailed) throw new Error('No link was mailed');
	const origin = new URL(mailed).origin;
	return `${origin}/api/auth/verify-email?token=${unsigned}.${signature}`;
}

describe.runIf(Boolean(databaseUrl))('invites and an address released at the same moment', () => {
	it('an invite that waited for the address to be released is refused', async () => {
		const { auth } = await import('$lib/server/auth');
		const { InviteError } = await import('$lib/server/organization-access');
		const admin = await account('admin');
		const member = await account();
		const { invite, orgId } = await invited(address());

		// Hold the account row so the release stops part-way, then send an invite to the address.
		const blocker = await hold((tx) =>
			tx.unsafe('select id from "user" where id = $1 for update', [member.id])
		);
		const release = settle(
			auth.api.adminUpdateUser({
				body: { userId: member.id, data: { email: address() } },
				headers: admin.headers
			})
		);
		await blockedBehind(blocker.pid, 1);
		const sent = settle(invite(member.email));
		await blockedBehind(blocker.pid, 2, () => sent.state.done);
		await blocker.release();
		const [released, issued] = await Promise.all([release, sent]);

		expect(released.ok).toBe(true);
		// The owner meant the account that held the address; it has gone, so nothing is sent.
		expect(issued.ok).toBe(false);
		if (!issued.ok) expect(issued.error).toBeInstanceOf(InviteError);
		const [{ open }] = await sql`select count(*)::int as open from organization_invites
			where organization_id = ${orgId} and email = ${member.email} and revoked_at is null`;
		expect(open).toBe(0);
	});

	it('only the account an invite was sent to can accept it', async () => {
		const { acceptOrganizationInvite } = await import('$lib/server/organization-access');
		const member = await account();
		const { mine, invite } = await invited(member.email);
		const [row] = await sql`select invitee_user_id, invitee_recorded from organization_invites
			where token = ${mine.token}`;
		expect(row).toEqual({ invitee_user_id: member.id, invitee_recorded: true });

		// The address moves without the usual cancellation, and someone else takes it.
		await sql`update "user" set email = ${address()} where id = ${member.id}`;
		await expect(newcomerAccepts(member.email, mine.token)).rejects.toThrow(
			/sent to another account/
		);
		expect(await isOpen(mine.token)).toBe(true);

		// An invite to an address nobody held is for the first account to take it.
		const fresh = address();
		const toFresh = await invite(fresh);
		await expect(newcomerAccepts(fresh, toFresh.token)).resolves.toBeTruthy();
		await expect(acceptOrganizationInvite(mine.token, member.id)).rejects.toThrow();
	});

	it('refuses an invite written without its intended account', async () => {
		const { acceptOrganizationInvite } = await import('$lib/server/organization-access');
		const member = await account();
		const { orgId } = await invited(address());
		const [owner] = await sql`select user_id from user_org_memberships
			where organization_id = ${orgId}`;
		const token = crypto.randomUUID();
		await sql`insert into organization_invites
			(organization_id, email, role, token, invited_by_id, expires_at)
			values (${orgId}, ${member.email}, 'editor', ${token}, ${owner.user_id}, now() + interval '1 day')`;

		await expect(acceptOrganizationInvite(token, member.id)).rejects.toThrow(/new invite/);
	});

	it.each([
		['a confirmation link checked against the old address', 'link'],
		['an admin removal', 'remove'],
		['an erasure', 'erase']
	])(
		'%s that loses a race with another change leaves no open invite to an address nobody holds',
		async (_, kind) => {
			const { auth } = await import('$lib/server/auth');
			const { deleteUserAccount } = await import('$lib/server/privacy');
			const admin = await account('admin');
			const member = await account();
			const taken = address();
			const { invite } = await invited(address());
			const toTaken = await invite(taken);
			const final = kind === 'link' ? await changeLink(member, address()) : '';

			// Another change moves the account to `taken`, committing after the release has started.
			const blocker = await hold((tx) =>
				tx.unsafe('update "user" set email = $1 where id = $2', [taken, member.id])
			);
			const run =
				kind === 'link'
					? auth.handler(new Request(final))
					: kind === 'remove'
						? auth.api.removeUser({ body: { userId: member.id }, headers: admin.headers })
						: deleteUserAccount(member.id);
			const releasing = settle(Promise.resolve(run));
			await blockedBehind(blocker.pid, 1, () => releasing.state.done);
			await blocker.release();
			await releasing;

			const [row] = await sql`select email from "user" where id = ${member.id}`;
			// Either the account still holds `taken`, or the invite to it was cancelled with it.
			expect(row?.email === taken || !(await isOpen(toTaken.token))).toBe(true);
		}
	);

	// Erasure locks the account row and then deletes the account's rows one table after another.
	// Holding its follow row stops it just after the account lock, so the other side can be
	// started against it. Before the fix each pair deadlocked and Postgres aborted one of them.
	async function erasureParked(userId: string, orgId: string) {
		const { deleteUserAccount } = await import('$lib/server/privacy');
		await sql`insert into org_follows (user_id, organization_id) values (${userId}, ${orgId})`;
		const blocker = await hold((tx) =>
			tx.unsafe('select id from org_follows where user_id = $1 for update', [userId])
		);
		const erasing = settle(deleteUserAccount(userId));
		await blockedBehind(blocker.pid, 1);
		return { blocker, erasing };
	}

	const notDeadlocked = (result: Awaited<ReturnType<typeof settle>>) =>
		result.ok ||
		!String((result.error as { cause?: { code?: string } })?.cause?.code).match(/40P01/);

	it('accepting an invite while its sender is erased does not deadlock', async () => {
		const { acceptOrganizationInvite, InviteError } =
			await import('$lib/server/organization-access');
		const member = await account();
		const { mine, orgId } = await invited(member.email);
		const [owner] = await sql`select user_id from user_org_memberships
			where organization_id = ${orgId}`;

		const { blocker, erasing } = await erasureParked(owner.user_id, orgId);
		const accepting = settle(acceptOrganizationInvite(mine.token, member.id));
		await blockedBehind(blocker.pid, 2, () => accepting.state.done);
		await blocker.release();
		const [erased, accepted] = await Promise.all([erasing, accepting]);

		expect(erased).toMatchObject({ ok: true });
		expect(notDeadlocked(accepted)).toBe(true);
		// The sender is gone, so the invite carries no authority.
		expect(accepted.ok).toBe(false);
		if (!accepted.ok) expect(accepted.error).toBeInstanceOf(InviteError);
	});

	it('accepting an invite from a removed sender while the organization is merged does not deadlock', async () => {
		const { acceptOrganizationInvite, InviteError } =
			await import('$lib/server/organization-access');
		const { mergeOrganizations } = await import('$lib/server/organizations');
		const member = await account();
		const { mine, orgId } = await invited(member.email);
		const [kept] = await sql`insert into organizations (slug, name)
			values (${crypto.randomUUID()}, 'Kept org') returning id`;
		orgIds.push(kept.id);
		// The sender's row comes first in id order and the returning member's second.
		await sql`update user_org_memberships
			set id = '00000000-0000-4000-8000-000000000001', status = 'revoked'
			where organization_id = ${orgId}`;
		await sql`insert into user_org_memberships (id, user_id, organization_id, role, status)
			values ('00000000-0000-4000-8000-000000000002', ${member.id}, ${orgId}, 'editor', 'revoked')`;

		const blocker = await hold((tx) =>
			tx.unsafe('select id from user_org_memberships where user_id = $1 for update', [member.id])
		);
		const accepting = settle(acceptOrganizationInvite(mine.token, member.id));
		await blockedBehind(blocker.pid, 1, () => accepting.state.done);
		const merging = settle(mergeOrganizations(kept.id, [orgId]));
		await blockedBehind(blocker.pid, 2, () => merging.state.done);
		await blocker.release();
		const [accepted, merged] = await Promise.all([accepting, merging]);

		expect(merged).toMatchObject({ ok: true });
		expect(accepted.ok).toBe(false);
		if (!accepted.ok) expect(accepted.error).toBeInstanceOf(InviteError);
	});

	it('accepting an invite twice while its organization is merged does not deadlock', async () => {
		const { acceptOrganizationInvite, InviteError } =
			await import('$lib/server/organization-access');
		const { mergeOrganizations } = await import('$lib/server/organizations');
		const member = await account();
		const { mine, orgId } = await invited(member.email);
		const [kept, first] = await sql`insert into organizations (slug, name) values
			(${crypto.randomUUID()}, 'Kept org'), (${crypto.randomUUID()}, 'First org') returning id`;
		orgIds.push(kept.id, first.id);
		// The sender's row sorts after the one the member is about to get.
		const [sender] = await sql`update user_org_memberships
			set id = 'ffffffff-ffff-4fff-bfff-ffffffffffff'
			where organization_id = ${orgId} returning id`;
		await sql`insert into org_follows (user_id, organization_id) values (${member.id}, ${first.id})`;

		// The merge starts before the member's new row exists, then stops halfway on the follow.
		const senderHeld = await hold((tx) =>
			tx.unsafe('select id from user_org_memberships where id = $1 for update', [sender.id])
		);
		const followHeld = await hold((tx) =>
			tx.unsafe('select id from org_follows where user_id = $1 for update', [member.id])
		);
		const accepting = settle(acceptOrganizationInvite(mine.token, member.id));
		await blockedBehind(senderHeld.pid, 1, () => accepting.state.done);
		const merging = settle(mergeOrganizations(kept.id, [first.id, orgId]));
		await blockedBehind(senderHeld.pid, 2, () => merging.state.done);
		await senderHeld.release();
		expect(await accepting).toMatchObject({ ok: true });
		await blockedBehind(followHeld.pid, 1, () => merging.state.done);
		await sql`update organization_invites set accepted_at = null where token = ${mine.token}`;
		const again = settle(acceptOrganizationInvite(mine.token, member.id));
		await blockedBehind(followHeld.pid, 2, () => again.state.done);
		await followHeld.release();
		const [merged, repeated] = await Promise.all([merging, again]);

		expect(merged).toMatchObject({ ok: true });
		expect(repeated.ok).toBe(false);
		if (!repeated.ok) expect(repeated.error).toBeInstanceOf(InviteError);
		const members = await sql`select user_id from user_org_memberships
			where organization_id = ${kept.id} and status = 'active'`;
		expect(members).toHaveLength(2);
	});

	it('approving a claim while the claimant is erased does not deadlock', async () => {
		const { reviewOrganizationClaimRequest } = await import('$lib/server/organization-access');
		const admin = await account('admin');
		const claimant = await account();
		const [org] = await sql`insert into organizations (slug, name)
			values (${crypto.randomUUID()}, 'Claimed org') returning id`;
		orgIds.push(org.id);
		const [claim] = await sql`insert into organization_claim_requests
			(organization_id, requester_user_id, requested_email)
			values (${org.id}, ${claimant.id}, ${claimant.email}) returning id`;

		const { blocker, erasing } = await erasureParked(claimant.id, org.id);
		const approving = settle(
			reviewOrganizationClaimRequest({
				claimRequestId: claim.id,
				organizationId: org.id,
				reviewerId: admin.id,
				status: 'approved'
			})
		);
		await blockedBehind(blocker.pid, 2, () => approving.state.done);
		await blocker.release();
		const [erased, approved] = await Promise.all([erasing, approving]);

		expect(erased).toMatchObject({ ok: true });
		expect(notDeadlocked(approved)).toBe(true);
		const [{ members }] = await sql`select count(*)::int as members from user_org_memberships
			where organization_id = ${org.id}`;
		expect(members).toBe(0);
	});

	it('a confirmation link cannot put an address back on an account erased meanwhile', async () => {
		const { auth } = await import('$lib/server/auth');
		const { deleteUserAccount } = await import('$lib/server/privacy');
		const member = await account();
		const next = address();
		const final = await changeLink(member, next);

		const blocker = await hold((tx) =>
			tx.unsafe('select id from "user" where id = $1 for update', [member.id])
		);
		const erasing = settle(deleteUserAccount(member.id));
		await blockedBehind(blocker.pid, 1);
		const confirming = settle(auth.handler(new Request(final)));
		await blockedBehind(blocker.pid, 2, () => confirming.state.done);
		await blocker.release();
		await Promise.all([erasing, confirming]);

		const [row] = await sql`select email from "user" where id = ${member.id}`;
		expect(row.email).not.toBe(next);
		expect(row.email).not.toBe(member.email);
	});

	it('keeps the invites when the email write fails', async () => {
		const { auth } = await import('$lib/server/auth');
		const member = await account();
		const { mine } = await invited(member.email);
		const next = address();
		const final = await changeLink(member, next);
		// Someone else takes the new address before the last link is followed.
		const id = crypto.randomUUID();
		await sql`insert into "user" (id, name, email) values (${id}, 'Taken', ${next})`;
		userIds.push(id);

		const done = await auth.handler(new Request(final)).catch(() => null);

		expect(done === null || done.status >= 400).toBe(true);
		const [row] = await sql`select email from "user" where id = ${member.id}`;
		expect(row.email).toBe(member.email);
		expect(await isOpen(mine.token)).toBe(true);
	});

	it('cancels them for an account whose id is not plain ASCII', async () => {
		const { auth } = await import('$lib/server/auth');
		await account(); // mails a link, whose origin the signed link uses
		const id = `üser-${crypto.randomUUID()}`;
		const email = address();
		await sql`insert into "user" (id, name, email, email_verified) values (${id}, 'Ü', ${email}, true)`;
		userIds.push(id);
		const { mine } = await invited(email);

		const done = await auth.handler(new Request(await signedChangeLink(id, email, address())));

		expect(done.status).toBeLessThan(400);
		const [row] = await sql`select email from "user" where id = ${id}`;
		expect(row.email).not.toBe(email);
		expect(await isOpen(mine.token)).toBe(false);
	});

	it('issuing, accepting and cancelling read an address the same way', async () => {
		const { auth } = await import('$lib/server/auth');
		const { acceptOrganizationInvite } = await import('$lib/server/organization-access');
		const admin = await account('admin');
		const kept = await account();
		const leaving = await account();
		const { orgId } = await invited(address());
		const [owner] = await sql`select user_id from user_org_memberships
			where organization_id = ${orgId}`;
		// The old site, which shares the database, could store an address as typed.
		const legacy = async (email: string, holder: string) => {
			const token = crypto.randomUUID();
			await sql`insert into organization_invites
				(organization_id, email, role, token, invited_by_id, expires_at,
					invitee_user_id, invitee_recorded)
				values (${orgId}, ${email}, 'editor', ${token}, ${owner.user_id},
					now() + interval '1 day', ${holder}, true)`;
			return token;
		};
		const keptToken = await legacy(`  ${kept.email.toUpperCase()} `, kept.id);
		const leavingToken = await legacy(` ${leaving.email.toUpperCase()}  `, leaving.id);

		const { load } = await import('../src/routes/org-invites/[token]/+page.server');
		const page = await load({
			params: { token: keptToken },
			locals: { user: { id: kept.id, email: kept.email } },
			url: new URL(`https://kb.test/org-invites/${keptToken}`)
		} as never);
		expect(page).toMatchObject({ closed: null });
		await expect(acceptOrganizationInvite(keptToken, kept.id)).resolves.toBeTruthy();
		await auth.api.adminUpdateUser({
			body: { userId: leaving.id, data: { email: address() } },
			headers: admin.headers
		});
		expect(await isOpen(leavingToken)).toBe(false);
	});
});
