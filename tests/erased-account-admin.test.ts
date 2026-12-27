import { afterAll, describe, expect, it, vi } from 'vitest';
import postgres from 'postgres';

// An erased account stays erased: an admin cannot write details back onto it, and cannot remove
// the row while its erasure still needs it to finish.

vi.mock('$app/server', () => ({ getRequestEvent: () => undefined }));
vi.mock('$lib/server/email', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/email')>()),
	emailDeliveryConfigured: () => true,
	sendMail: async () => {}
}));

const databaseUrl = process.env.DATABASE_URL;
const sql = postgres(databaseUrl ?? 'postgres://kb:kbdev@localhost:5432/kb', { max: 1 });
const password = 'erased-test-password-123';
const userIds: string[] = [];

afterAll(async () => {
	if (userIds.length) {
		await sql`delete from privacy_requests where user_id in ${sql(userIds)}`;
		await sql`delete from "user" where id in ${sql(userIds)}`;
	}
	await sql.end({ timeout: 5 });
});

const address = () => `erased-${crypto.randomUUID()}@example.test`;

async function account(role = 'contributor') {
	const { auth } = await import('$lib/server/auth');
	const email = address();
	const { user } = await auth.api.signUpEmail({ body: { email, password, name: 'Erased' } });
	userIds.push(user.id);
	await sql`update "user" set email_verified = true, role = ${role} where id = ${user.id}`;
	const response = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
	const cookie = response.headers
		.getSetCookie()
		.map((part) => part.split(';')[0])
		.join('; ');
	return { id: user.id, email, headers: new Headers({ cookie }) };
}

describe.runIf(Boolean(databaseUrl))('an erased account', () => {
	it('refuses admin edits, and still edits a live account', async () => {
		const { auth } = await import('$lib/server/auth');
		const { buildDeletedEmail, deleteUserAccount } = await import('$lib/server/privacy');
		const admin = await account('admin');
		const live = await account();
		const member = await account();
		await deleteUserAccount(member.id);
		const [before] = await sql`select * from "user" where id = ${member.id}`;

		for (const data of [{ name: 'Back again' }, { email: address() }]) {
			await expect(
				auth.api.adminUpdateUser({ body: { userId: member.id, data }, headers: admin.headers })
			).rejects.toThrow(/erased/);
		}
		const [after] = await sql`select * from "user" where id = ${member.id}`;
		expect(after).toEqual(before);
		expect(after.email).toBe(buildDeletedEmail(member.id));

		await auth.api.adminUpdateUser({
			body: { userId: live.id, data: { name: 'Renamed' } },
			headers: admin.headers
		});
		const [renamed] = await sql`select name from "user" where id = ${live.id}`;
		expect(renamed.name).toBe('Renamed');
	});

	it('cannot be removed by an admin, so its erasure keeps its owner', async () => {
		const { auth } = await import('$lib/server/auth');
		const { deleteUserAccount, requeueAccountErasure } = await import('$lib/server/privacy');
		const admin = await account('admin');
		const member = await account();
		// The file removal fails here (no bucket), so the erasure stays queued for a retry.
		await deleteUserAccount(member.id);

		await expect(
			auth.api.removeUser({ body: { userId: member.id }, headers: admin.headers })
		).rejects.toThrow(/erased/);

		const [row] = await sql`select id from "user" where id = ${member.id}`;
		expect(row?.id).toBe(member.id);
		const [request] = await sql`select user_id from privacy_requests
			where user_id = ${member.id} and request_type = 'delete_account'`;
		expect(request?.user_id).toBe(member.id);
		// A file that lands late can still be tied back to the erasure.
		expect(await requeueAccountErasure(member.id)).not.toBeNull();
	});
});
