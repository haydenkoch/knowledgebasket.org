import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { frontend, cms, jars, localFetch, request, signed } from './wordpress-auth-smoke.mjs';

const database = new URL(process.env.DATABASE_URL);
assert.equal(database.hostname, '127.0.0.1');
assert.equal(database.port, '55432');
assert.equal(database.pathname, '/knowledgebasket');
function wp(...args) {
	return execFileSync(
		'docker',
		['compose', '-f', 'infra/local/compose.yml', 'run', '--rm', '-T', 'wp', 'wp', ...args],
		{ encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }
	).trim();
}
assert.equal(wp('config', 'get', 'WP_ENVIRONMENT_TYPE'), 'local');
const username = `kb-smoke-${randomBytes(6).toString('hex')}`;
const email = `${username}@example.test`;
const password = `Local-${randomBytes(24).toString('hex')}!`;
const nextPassword = `Local-${randomBytes(24).toString('hex')}!`;
const sql = postgres(process.env.DATABASE_URL, { max: 1 });
let userId;
const mailIds = new Set();
const form = (values) => ({
	method: 'POST',
	headers: { origin: cms, 'content-type': 'application/x-www-form-urlencoded' },
	body: new URLSearchParams(values)
});

async function resetFromEmail(newPassword) {
	let link;
	for (let attempt = 0; attempt < 8 && !link; attempt++) {
		const search = await globalThis.fetch(
			`http://127.0.0.1:58025/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
			{ signal: AbortSignal.timeout(5000) }
		);
		assert.ok(search.ok);
		for (const message of (await search.json()).messages ?? []) {
			if (mailIds.has(message.ID)) continue;
			const details = await (
				await globalThis.fetch(
					`http://127.0.0.1:58025/api/v1/message/${encodeURIComponent(message.ID)}`,
					{ signal: AbortSignal.timeout(5000) }
				)
			).json();
			const urls =
				(details.Text ?? '').match(
					/https:\/\/knowledgebasket-cms\.local\/wp-login\.php[^\s<>]+/g
				) ?? [];
			link = urls.find(
				(url) => new URL(url.replaceAll('&amp;', '&')).searchParams.get('action') === 'rp'
			);
			if (link) {
				mailIds.add(message.ID);
				break;
			}
		}
		if (!link) await new Promise((resolve) => setTimeout(resolve, 500));
	}
	assert.ok(link, 'Mailpit must receive the native WordPress password email');
	link = link.replaceAll('&amp;', '&');
	const start = await request(link);
	assert.equal(start.status, 302);
	assert.ok(
		!new URL(start.headers.get('location'), cms).searchParams.has('error'),
		'Reset key must be valid'
	);
	const screen = await request(new URL(start.headers.get('location'), cms));
	assert.equal(screen.status, 200);
	assert.match(await screen.text(), /name="rp_key"/);
	const complete = await request(
		`${cms}/wp-login.php?action=resetpass`,
		form({ pass1: newPassword, pass2: newPassword, rp_key: new URL(link).searchParams.get('key') })
	);
	assert.equal(complete.status, 200);
	assert.match(await complete.text(), /Your password has been reset/);
	return link;
}

async function login(secret) {
	jars.clear();
	const start = await request(`${frontend}/auth/login?redirect=/account`);
	const authorize = start.headers.get('location');
	await request(`${cms}/wp-login.php`);
	const response = await request(
		`${cms}/wp-login.php`,
		form({ log: username, pwd: secret, testcookie: '1', redirect_to: authorize })
	);
	assert.equal(response.status, 302, 'Fixture password must work');
	const granted = await request(authorize);
	assert.equal(granted.status, 303);
	const complete = await request(granted.headers.get('location'));
	assert.equal(complete.status, 303);
	const header = complete.headers
		.getSetCookie()
		.find((value) => value.startsWith('__Host-kb-wordpress='));
	for (const pattern of [/Secure/i, /HttpOnly/i, /SameSite=Lax/i, /Path=\//i])
		assert.match(header, pattern);
	assert.doesNotMatch(header, /Domain=/i);
	return decodeURIComponent(jars.get(frontend).get('__Host-kb-wordpress'));
}
async function session(cookie, expectedStatus = 200) {
	const response = await localFetch(
		`${cms}/wp-json/kb/v1/auth/session`,
		signed('session', { cookie })
	);
	assert.equal(response.status, expectedStatus);
	return expectedStatus === 200 ? (await response.json()).user : null;
}

try {
	jars.clear();
	const register = await request(`${frontend}/auth/register`);
	assert.equal(new URL(register.headers.get('location')).searchParams.get('action'), 'register');
	const registered = await request(
		register.headers.get('location'),
		form({ user_login: username, user_email: email })
	);
	assert.equal(registered.status, 302, 'Native registration must succeed');
	userId = wp('user', 'get', username, '--field=ID');
	assert.match(userId, /^\d+$/);
	await resetFromEmail(password);
	let cookie = await login(password);
	assert.equal((await session(cookie)).role, 'contributor');
	assert.equal((await request(`${frontend}/admin`)).headers.get('location'), '/auth/unauthorized');
	console.log('PASS: native signup, email activation, subscriber login and staff access denial');

	for (const [role, expected] of [
		['editor', 'moderator'],
		['administrator', 'admin'],
		['subscriber', 'contributor']
	]) {
		wp('user', 'set-role', username, role);
		assert.equal((await session(cookie)).role, expected);
	}
	console.log('PASS: WordPress role changes take effect on existing sessions');

	const forgot = await request(`${frontend}/auth/forgot-password`);
	assert.equal(new URL(forgot.headers.get('location')).searchParams.get('action'), 'lostpassword');
	assert.equal(
		(await request(forgot.headers.get('location'), form({ user_login: email }))).status,
		302
	);
	const resetLink = await resetFromEmail(nextPassword);
	await session(cookie, 401);
	const replayStart = await request(resetLink);
	const replay = await request(new URL(replayStart.headers.get('location'), cms));
	assert.match(replay.headers.get('location') ?? '', /error=invalidkey/);
	jars.clear();
	await request(`${cms}/wp-login.php`);
	const oldPassword = await request(
		`${cms}/wp-login.php`,
		form({ log: username, pwd: password, testcookie: '1' })
	);
	assert.equal(oldPassword.status, 200);
	assert.match(await oldPassword.text(), /login_error/);
	cookie = await login(nextPassword);
	console.log('PASS: password reset invalidates old sessions, passwords and reset links');

	const profile = await request(`${cms}/wp-admin/profile.php`);
	assert.equal(profile.status, 200, 'Native profile must load');
	const logoutUrl = (await profile.text())
		.match(/href=["']([^"']*action=logout[^"']*)["']/)?.[1]
		?.replace(/&(?:amp|#0*38|#x0*26);/gi, '&');
	assert.ok(logoutUrl, 'Native profile must expose its nonce-protected logout');
	assert.equal((await request(logoutUrl)).status, 302);
	await session(cookie, 401);
	cookie = await login(nextPassword);
	wp('user', 'meta', 'update', username, '_kb_disabled', '1');
	await session(cookie, 401);
	assert.equal((await request(`${cms}/wp-admin/profile.php`)).status, 302);
	wp('user', 'meta', 'update', username, '_kb_disabled', '0');
	await session(cookie, 401);
	await login(nextPassword);
	console.log(
		'PASS: native logout, account disable, native access denial and fresh login after re-enable'
	);
} finally {
	if (userId) {
		assert.equal(wp('user', 'get', userId, '--field=user_login'), username);
		assert.equal(wp('user', 'get', userId, '--field=user_email'), email);
		const projectedId = `wp:knowledgebasket-local:${userId}`;
		await sql.begin(async (tx) => {
			await tx`delete from wordpress_identities where user_id = ${projectedId}`;
			await tx`delete from "user" where id = ${projectedId} and email = ${email}`;
		});
		wp('user', 'delete', userId, '--yes');
		console.log('Removed the disposable smoke account and its local identity projection.');
	}
	await sql.end();
}
