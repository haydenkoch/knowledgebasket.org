import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import { startDevServer } from './helpers/dev-server';

// End-to-end coverage of the better-auth integration against a real dev server and
// Postgres: credential sign-in, sessions, sign-out, admin role access, the Google
// OAuth start/callback, and password reset. Guards against silent API changes when
// better-auth is upgraded.

let server: Awaited<ReturnType<typeof startDevServer>>;
const sql = postgres(process.env.DATABASE_URL ?? 'postgres://kb:kbdev@localhost:5432/kb');
const cleanups: Array<() => Promise<void>> = [];

type Role = 'contributor' | 'moderator' | 'admin';

async function createCredentialUser(role: Role, options: { banned?: boolean } = {}) {
	const { hashPassword } = await import('../node_modules/better-auth/dist/crypto/password.mjs');
	const id = randomUUID();
	const email = `auth-flow-${role}-${randomUUID()}@example.com`;
	const password = 'authflowpass123';
	const passwordHash = await hashPassword(password);

	await sql`insert into "user" (id, name, email, email_verified, role, banned, created_at, updated_at)
		values (${id}, 'Auth Flow User', ${email}, true, ${role}, ${options.banned ?? false}, now(), now())`;
	await sql`insert into account (id, account_id, provider_id, user_id, password, created_at, updated_at)
		values (${randomUUID()}, ${id}, 'credential', ${id}, ${passwordHash}, now(), now())`;

	cleanups.push(async () => {
		await sql`delete from verification where value = ${id}`;
		await sql`delete from "user" where id = ${id}`;
	});

	return { id, email, password };
}

function cookieHeaderFrom(response: Response): string {
	return response.headers
		.getSetCookie()
		.map((part) => part.split(';')[0])
		.filter((part) => !part.endsWith('='))
		.join('; ');
}

function postForm(path: string, body: Record<string, string>, cookie = '') {
	return fetch(`${server.baseUrl}${path}`, {
		method: 'POST',
		redirect: 'manual',
		headers: {
			accept: 'text/html',
			'content-type': 'application/x-www-form-urlencoded',
			origin: server.baseUrl,
			...(cookie ? { cookie } : {})
		},
		body: new URLSearchParams(body)
	});
}

async function signIn(email: string, password: string, redirect?: string) {
	const response = await postForm('/auth/login?/signIn', {
		email,
		password,
		...(redirect ? { redirect } : {})
	});
	return { response, cookie: cookieHeaderFrom(response) };
}

async function getSession(cookie: string) {
	const response = await fetch(`${server.baseUrl}/api/auth/get-session`, {
		headers: { cookie }
	});
	expect(response.status).toBe(200);
	return (await response.json()) as {
		session: { id: string; token: string; userId: string };
		user: { id: string; email: string; role: string };
	} | null;
}

describe('better-auth flows', () => {
	beforeAll(async () => {
		server = await startDevServer(4179, {
			MEILISEARCH_HOST: 'http://127.0.0.1:65534',
			GOOGLE_CLIENT_ID: 'test-google-client-id.apps.googleusercontent.com',
			GOOGLE_CLIENT_SECRET: 'test-google-client-secret'
		});
	});

	afterAll(async () => {
		await server?.stop();
		for (const cleanup of cleanups) await cleanup();
		await sql.end({ timeout: 5 });
	});

	it('rejects a wrong password without issuing a session', async () => {
		const user = await createCredentialUser('contributor');
		const { response, cookie } = await signIn(user.email, 'not-the-password');

		expect(response.status).toBe(400);
		expect(cookie).not.toContain('session_token');
		const [{ count }] =
			await sql`select count(*)::int as count from session where user_id = ${user.id}`;
		expect(count).toBe(0);
	});

	it('starts Google registration with the local callback', async () => {
		const result = await postForm('/auth/register?/signUpWithGoogle', {});
		expect(result.status).toBe(302);
		const destination = new URL(result.headers.get('location') ?? '');
		expect(destination.origin).toBe('https://accounts.google.com');
		expect(destination.searchParams.get('redirect_uri')).toBe(
			`${server.baseUrl}/api/auth/callback/google`
		);
	});

	it('signs in with email and password and can start linking Google', async () => {
		const user = await createCredentialUser('contributor');
		const { response, cookie } = await signIn(user.email, user.password);

		expect(response.status).toBe(302);
		expect(response.headers.get('location')).toBe('/');
		expect(cookie).toContain('better-auth.session_token=');

		const session = await getSession(cookie);
		expect(session?.user.id).toBe(user.id);
		expect(session?.user.email).toBe(user.email);
		expect(session?.user.role).toBe('contributor');
		const link = await postForm('/account/settings?/linkGoogle', {}, cookie);
		expect(link.status).toBe(302);
		const destination = new URL(link.headers.get('location') ?? '');
		expect(destination.origin).toBe('https://accounts.google.com');
		expect(destination.searchParams.get('redirect_uri')).toBe(
			`${server.baseUrl}/api/auth/callback/google`
		);
	});

	it('revokes the session on sign-out', async () => {
		const user = await createCredentialUser('contributor');
		const { cookie } = await signIn(user.email, user.password);
		expect((await getSession(cookie))?.user.id).toBe(user.id);

		const response = await postForm('/auth/logout', {}, cookie);
		expect(response.status).toBe(303);
		expect(response.headers.get('location')).toBe('/auth/login');

		expect(await getSession(cookie)).toBeNull();
		const [{ count }] =
			await sql`select count(*)::int as count from session where user_id = ${user.id}`;
		expect(count).toBe(0);
	});

	it('blocks banned users from signing in', async () => {
		const user = await createCredentialUser('contributor', { banned: true });
		const { response, cookie } = await signIn(user.email, user.password);

		expect(response.status).toBe(400);
		expect(await response.text()).toContain('has been disabled');
		expect(cookie).not.toContain('session_token');
	});

	it('grants admins access to the admin area and the admin plugin API', async () => {
		const admin = await createCredentialUser('admin');
		const { response, cookie } = await signIn(admin.email, admin.password);
		expect(response.status).toBe(302);
		expect(response.headers.get('location')).toBe('/admin');

		const page = await fetch(`${server.baseUrl}/admin`, {
			redirect: 'manual',
			headers: { cookie }
		});
		expect(page.status).toBe(200);

		const listUsers = await fetch(`${server.baseUrl}/api/auth/admin/list-users?limit=1`, {
			headers: { cookie }
		});
		expect(listUsers.status).toBe(200);
		expect(Array.isArray(((await listUsers.json()) as { users: unknown[] }).users)).toBe(true);

		const explicit = await signIn(admin.email, admin.password, '/account');
		expect(explicit.response.status).toBe(302);
		expect(explicit.response.headers.get('location')).toBe('/account');
	});

	it('keeps contributors out of the admin area and the admin plugin API', async () => {
		const user = await createCredentialUser('contributor');
		const { cookie } = await signIn(user.email, user.password);

		const page = await fetch(`${server.baseUrl}/admin`, {
			redirect: 'manual',
			headers: { cookie }
		});
		expect(page.status).toBe(303);
		expect(page.headers.get('location')).toBe('/auth/unauthorized');

		const listUsers = await fetch(`${server.baseUrl}/api/auth/admin/list-users?limit=1`, {
			headers: { cookie }
		});
		expect(listUsers.status).toBe(403);
	});

	it('starts Google sign-in with a signed state and rejects a forged callback', async () => {
		const start = await postForm('/auth/login?/signInGoogle', { redirect: '/account' });
		expect(start.status).toBe(302);

		const location = new URL(start.headers.get('location') ?? '');
		expect(location.origin).toBe('https://accounts.google.com');
		expect(location.searchParams.get('client_id')).toBe(
			'test-google-client-id.apps.googleusercontent.com'
		);
		expect(location.searchParams.get('redirect_uri')).toBe(
			`${server.baseUrl}/api/auth/callback/google`
		);
		expect(location.searchParams.get('scope')).toContain('email');
		expect(location.searchParams.get('prompt')).toBe('select_account');
		expect(location.searchParams.get('state')).toBeTruthy();

		const callback = await fetch(
			`${server.baseUrl}/api/auth/callback/google?state=forged-state&code=forged-code`,
			{ redirect: 'manual' }
		);
		expect(callback.status).toBe(302);
		expect(callback.headers.get('location')).toContain('error=');
		expect(cookieHeaderFrom(callback)).not.toContain('session_token');
	});

	it('resolves accountInfo by local account row id, not the Google subject id', async () => {
		const user = await createCredentialUser('contributor');
		const rowId = randomUUID();
		const googleSubject = `google-sub-${randomUUID()}`;
		await sql`insert into account (id, account_id, provider_id, user_id, access_token, access_token_expires_at, created_at, updated_at)
			values (${rowId}, ${googleSubject}, 'google', ${user.id}, 'test-access-token', now() + interval '1 hour', now(), now())`;
		// Sign in through better-auth directly: the login form's app rate limit (8 per
		// window, shared by every request in this file) is already spent by earlier tests.
		const signInResponse = await fetch(`${server.baseUrl}/api/auth/sign-in/email`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', origin: server.baseUrl },
			body: JSON.stringify({ email: user.email, password: user.password })
		});
		expect(signInResponse.status).toBe(200);
		const cookie = cookieHeaderFrom(signInResponse);

		const accountInfo = (accountId: string) =>
			fetch(`${server.baseUrl}/api/auth/account-info?accountId=${encodeURIComponent(accountId)}`, {
				headers: { cookie }
			}).then(async (response) => ({ status: response.status, body: await response.text() }));

		const bySubject = await accountInfo(googleSubject);
		expect(bySubject.body).toContain('ACCOUNT_NOT_FOUND');

		const byRowId = await accountInfo(rowId);
		expect(byRowId.body).not.toContain('ACCOUNT_NOT_FOUND');
	});

	it('creates a password reset token from the forgot-password form', async () => {
		const user = await createCredentialUser('contributor');
		const response = await postForm('/auth/forgot-password?/requestReset', { email: user.email });
		expect(response.status).toBe(200);

		const rows = await sql`select identifier from verification where value = ${user.id}`;
		expect(rows.some((row) => String(row.identifier).startsWith('reset-password:'))).toBe(true);
	});
});
