import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { request as httpsRequest } from 'node:https';

const frontend = 'https://knowledgebasket.local';
const cms = 'https://knowledgebasket-cms.local';
if (process.env.ORIGIN !== frontend || process.env.CMS_ADMIN_URL !== `${cms}/wp-admin/`) {
	throw new Error('This smoke check only runs against the dedicated local stack.');
}
const jars = new Map();
// .local is mDNS on macOS. Pin only these local test hosts to Portless loopback.
// The original hostname remains in Host and TLS SNI; certificate checks stay enabled.
async function fetch(url, options = {}) {
	const target = new URL(url);
	assert.ok([frontend, cms].includes(target.origin), 'Smoke requests must stay local');
	return new Promise((resolve, reject) => {
		const req = httpsRequest(
			target,
			{
				method: options.method ?? 'GET',
				headers: options.headers,
				lookup: (_hostname, opts, callback) =>
					opts.all
						? callback(null, [{ address: '127.0.0.1', family: 4 }])
						: callback(null, '127.0.0.1', 4)
			},
			(incoming) => {
				const chunks = [];
				incoming.on('data', (chunk) => chunks.push(chunk));
				incoming.on('error', reject);
				incoming.on('end', () => {
					const headers = new Headers();
					for (let i = 0; i < incoming.rawHeaders.length; i += 2)
						headers.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1]);
					const body = [204, 205, 304].includes(incoming.statusCode) ? null : Buffer.concat(chunks);
					resolve(new Response(body, { status: incoming.statusCode, headers }));
				});
			}
		);
		req.setTimeout(15000, () =>
			req.destroy(new Error(`Local request timed out: ${target.pathname}`))
		);
		req.on('error', reject);
		req.end(options.body?.toString());
	});
}
async function request(url, options = {}) {
	const origin = new URL(url).origin;
	const jar = jars.get(origin) ?? new Map();
	const response = await fetch(url, {
		...options,
		redirect: 'manual',
		headers: {
			cookie: [...jar].map(([key, value]) => `${key}=${value}`).join('; '),
			...options.headers
		}
	});
	for (const item of response.headers.getSetCookie()) {
		const pair = item.split(';')[0];
		const separator = pair.indexOf('=');
		const key = pair.slice(0, separator),
			value = pair.slice(separator + 1);
		if (/max-age=0/i.test(item) || !value) jar.delete(key);
		else jar.set(key, value);
	}
	jars.set(origin, jar);
	return response;
}
function signed(action, payload) {
	const route = `/kb/v1/auth/${action}`,
		body = JSON.stringify(payload);
	const timestamp = String(Math.floor(Date.now() / 1000)),
		nonce = randomBytes(32).toString('hex');
	const signature = createHmac('sha256', process.env.CMS_SECRET)
		.update(`POST\n${route}\n${timestamp}\n${nonce}\n${body}`)
		.digest('hex');
	return {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'x-kb-timestamp': timestamp,
			'x-kb-nonce': nonce,
			'x-kb-signature': signature
		},
		body
	};
}
const home = await request(frontend);
assert.equal(home.status, 200);
assert.match(await home.text(), /Search the Knowledge Basket/);
console.log('PASS: preserved frontend homepage');
const start = await request(`${frontend}/auth/login?redirect=/account`);
assert.equal(start.status, 303);
const authorize = start.headers.get('location');
assert.equal(new URL(authorize).origin, cms);
assert.match(start.headers.get('set-cookie'), /HttpOnly/i);
assert.match(start.headers.get('set-cookie'), /Secure/i);
console.log('PASS: frontend login state cookie');

await request(`${cms}/wp-login.php`);
const login = await request(`${cms}/wp-login.php`, {
	method: 'POST',
	headers: { 'content-type': 'application/x-www-form-urlencoded', origin: cms },
	body: new URLSearchParams({
		log: 'kbadmin',
		pwd: 'local-kb-admin-change-me',
		'wp-submit': 'Log In',
		redirect_to: authorize,
		testcookie: '1'
	})
});
assert.equal(login.status, 302, 'Native WordPress login must succeed');
console.log('PASS: native WordPress login');
const consent = await request(authorize);
assert.equal(consent.status, 303);
const callback = consent.headers.get('location');
assert.equal(new URL(callback).origin, frontend);
const completed = await request(callback);
assert.equal(completed.status, 303, 'Frontend must accept its own one-time code');
assert.equal(completed.headers.get('location'), '/account');
assert.match(completed.headers.get('set-cookie'), /__Host-kb-wordpress=/);
assert.equal(completed.headers.get('referrer-policy'), 'no-referrer');
console.log('PASS: frontend auth callback');
const session = jars.get(frontend).get('__Host-kb-wordpress');
assert.ok(session);
const cookie = decodeURIComponent(session);
const status = await fetch(`${cms}/wp-json/kb/v1/auth/session`, signed('session', { cookie }));
assert.equal(status.status, 200);
assert.equal((await status.json()).user.role, 'admin');
assert.equal((await request(`${frontend}/account`)).status, 200);
assert.equal(
	(await request(`${frontend}/admin/users`)).headers.get('location'),
	`${cms}/wp-admin/users.php`
);

const replay = await request(callback);
assert.equal(replay.status, 400, 'Replayed browser callback must fail');
const forged = await fetch(`${cms}/wp-json/kb/v1/auth/session`, {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ cookie })
});
assert.equal(forged.status, 401, 'Unsigned session request must fail');
const original = signed('session', { cookie });
assert.equal((await fetch(`${cms}/wp-json/kb/v1/auth/session`, original)).status, 200);
assert.equal(
	(await fetch(`${cms}/wp-json/kb/v1/auth/session`, original)).status,
	401,
	'Service nonce replay must fail'
);

// Get an independent code to check verifier enforcement and atomic consumption.
const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const codeResponse = await request(
	`${cms}/wp-admin/admin-post.php?${new URLSearchParams({ action: 'kb_authorize', state: randomBytes(32).toString('hex'), challenge })}`
);
const code = new URL(codeResponse.headers.get('location')).searchParams.get('code');
assert.equal(
	(
		await fetch(
			`${cms}/wp-json/kb/v1/auth/exchange`,
			signed('exchange', { code, verifier: 'x'.repeat(43) })
		)
	).status,
	401
);
assert.equal(
	(await fetch(`${cms}/wp-json/kb/v1/auth/exchange`, signed('exchange', { code, verifier })))
		.status,
	200
);
assert.equal(
	(await fetch(`${cms}/wp-json/kb/v1/auth/exchange`, signed('exchange', { code, verifier })))
		.status,
	401
);

assert.equal(
	(
		await request(`${frontend}/auth/logout`, {
			method: 'POST',
			headers: { origin: 'https://evil.invalid' }
		})
	).status,
	403
);
const logout = await request(`${frontend}/auth/logout`, {
	method: 'POST',
	headers: { origin: frontend, 'x-sveltekit-action': 'true' }
});
assert.equal(logout.status, 200);
assert.deepEqual(await logout.json(), { type: 'redirect', status: 303, location: '/' });
assert.equal(
	(await fetch(`${cms}/wp-json/kb/v1/auth/session`, signed('session', { cookie }))).status,
	401,
	'Logout must revoke WordPress session'
);
assert.equal((await request(`${frontend}/api/auth/get-session`)).status, 410);
console.log(
	'PASS: live frontend, native WP login, identity mapping, account, admin redirect, secure cookies, state/code/nonce replay rejection, verifier check, CSRF rejection, enhanced logout and session revocation.'
);

export { frontend, cms, jars, fetch as localFetch, request, signed };
