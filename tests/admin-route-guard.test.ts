import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import { startDevServer } from './helpers/dev-server';

// Every /admin route must refuse signed-out and ordinary signed-in users, whatever the
// path spelling: SvelteKit routes `/%61dmin/...` to `/admin/...`. The globs pick up new
// admin routes automatically.

type RouteModule = Record<string, unknown> & {
	load?: (event: unknown) => unknown;
	actions?: Record<string, (event: unknown) => unknown>;
};

const pageModules = import.meta.glob<RouteModule>('/src/routes/admin/**/+page.server.ts');
const endpointModules = import.meta.glob<RouteModule>('/src/routes/admin/**/+server.ts');
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

function routePath(file: string): string {
	return file
		.replace(/^\/src\/routes/, '')
		.replace(/\/\+(page\.server|server)\.ts$/, '')
		.replace(/\/\([^/]+\)/g, '')
		.replace(/\[[^\]]+\]/g, () => randomUUID());
}

const encoded = (path: string) => path.replace(/^\/admin/, '/%61dmin');

async function loadRoutes() {
	// Imported one at a time: parallel imports of these modules can deadlock in vitest.
	const pages = [];
	for (const [file, importModule] of Object.entries(pageModules)) {
		pages.push({ file, path: routePath(file), mod: await importModule() });
	}
	const endpoints = [];
	for (const [file, importModule] of Object.entries(endpointModules)) {
		const mod = await importModule();
		endpoints.push({ file, path: routePath(file), methods: HTTP_METHODS.filter((m) => m in mod) });
	}
	return { pages, endpoints };
}

let routes: Awaited<ReturnType<typeof loadRoutes>>;
const contributor = { id: 'contributor-1', role: 'contributor', email: 'c@example.com' };

async function thrown(run: () => unknown): Promise<unknown> {
	try {
		await run();
	} catch (error) {
		return error;
	}
	return undefined;
}

describe('admin page modules refuse non-staff on their own', () => {
	beforeAll(async () => {
		routes = await loadRoutes();
		expect(routes.pages.length).toBeGreaterThan(30);
	});

	it('every load redirects signed-out and ordinary users before doing any work', async () => {
		for (const { file, path, mod } of routes.pages) {
			if (!mod.load) continue;
			const url = new URL(`http://localhost${path}`);
			const anonymous = await thrown(() => mod.load!({ locals: {}, url, params: {} }));
			expect(isRedirect(anonymous) && anonymous.location, file).toMatch(/^\/auth\/login\?/);
			const ordinary = await thrown(() =>
				mod.load!({ locals: { user: contributor }, url, params: {} })
			);
			expect(isRedirect(ordinary) && ordinary.location, file).toBe('/auth/unauthorized');
		}
	});

	it('answers an address that is not an id with not found, after the access check', async () => {
		const file = '/src/routes/admin/events/[id]/+page.server.ts';
		const { load } = routes.pages.find((page) => page.file === file)!.mod;
		const url = new URL('http://localhost/admin/events/not-an-id');
		const open = (user?: unknown) =>
			thrown(() => load!({ locals: { user }, url, params: { id: 'not-an-id' } }));
		expect(isRedirect(await open())).toBe(true);
		expect(await open({ id: 'staff-1', role: 'moderator' })).toMatchObject({ status: 404 });
	});

	it('every form action refuses signed-out and ordinary users before doing any work', async () => {
		for (const { file, path, mod } of routes.pages) {
			for (const [name, action] of Object.entries(mod.actions ?? {})) {
				const event = (user?: typeof contributor) => ({
					locals: user ? { user } : {},
					url: new URL(`http://localhost${path}?/${name}`),
					params: {},
					request: new Request(`http://localhost${path}?/${name}`, {
						method: 'POST',
						body: new URLSearchParams({ id: randomUUID(), ids: randomUUID() })
					})
				});
				const anonymous = await thrown(() => action(event()));
				expect(isHttpError(anonymous) && anonymous.status, `${file} ${name}`).toBe(401);
				const ordinary = await thrown(() => action(event(contributor)));
				expect(isHttpError(ordinary) && ordinary.status, `${file} ${name}`).toBe(403);
			}
		}
	});
});

describe('admin requests over HTTP, plain and percent-encoded', () => {
	let server: Awaited<ReturnType<typeof startDevServer>>;
	const sql = postgres(process.env.DATABASE_URL ?? 'postgres://kb:kbdev@localhost:5432/kb');
	const userId = randomUUID();
	let contributorCookie = '';

	beforeAll(async () => {
		routes ??= await loadRoutes();
		server = await startDevServer(4183);

		const { hashPassword } = await import('../node_modules/better-auth/dist/crypto/password.mjs');
		const email = `admin-guard-${userId}@example.com`;
		const password = 'adminguardpass123';
		await sql`insert into "user" (id, name, email, email_verified, role, created_at, updated_at)
			values (${userId}, 'Admin Guard Contributor', ${email}, true, 'contributor', now(), now())`;
		await sql`insert into account (id, account_id, provider_id, user_id, password, created_at, updated_at)
			values (${randomUUID()}, ${userId}, 'credential', ${userId}, ${await hashPassword(password)}, now(), now())`;
		const signIn = await fetch(`${server.baseUrl}/auth/login?/signIn`, {
			method: 'POST',
			redirect: 'manual',
			headers: {
				accept: 'text/html',
				'content-type': 'application/x-www-form-urlencoded',
				origin: server.baseUrl
			},
			body: new URLSearchParams({ email, password })
		});
		contributorCookie = signIn.headers
			.getSetCookie()
			.map((part) => part.split(';')[0])
			.filter((part) => !part.endsWith('='))
			.join('; ');
		expect(contributorCookie).toContain('session_token=');
	});

	afterAll(async () => {
		await server?.stop();
		await sql`delete from "user" where id = ${userId}`;
		await sql.end({ timeout: 5 });
	});

	function request(path: string, init: RequestInit = {}, cookie = '') {
		return fetch(`${server.baseUrl}${path}`, {
			redirect: 'manual',
			...init,
			headers: {
				origin: server.baseUrl,
				...(cookie ? { cookie } : {}),
				...(init.headers as Record<string, string>)
			}
		});
	}

	async function expectRefused(response: Response, label: string, signedIn: boolean) {
		const body = await response.text();
		if (response.status === 303) {
			expect(response.headers.get('location'), label).toMatch(
				signedIn ? /^\/auth\/unauthorized$/ : /^\/auth\/login\?/
			);
			return;
		}
		if (response.status === 200 && response.headers.get('content-type')?.includes('json')) {
			// Data requests carry redirects in the body.
			expect(JSON.parse(body), label).toMatchObject({ type: 'redirect' });
			return;
		}
		expect(response.status, `${label}: ${body.slice(0, 200)}`).toBe(signedIn ? 403 : 401);
	}

	for (const signedIn of [false, true]) {
		const who = signedIn ? 'an ordinary signed-in user' : 'a signed-out visitor';

		it(`refuses ${who} on every admin page, data request and action`, async () => {
			const cookie = signedIn ? contributorCookie : '';
			for (const { path, mod } of routes.pages) {
				for (const target of [path, encoded(path)]) {
					await expectRefused(
						await request(target, { headers: { accept: 'text/html' } }, cookie),
						`GET ${target}`,
						signedIn
					);
					await expectRefused(
						await request(
							`${target.replace(/\/$/, '')}/__data.json?x-sveltekit-invalidated=001`,
							{},
							cookie
						),
						`data ${target}`,
						signedIn
					);
					for (const name of Object.keys(mod.actions ?? {})) {
						const action = name === 'default' ? target : `${target}?/${name}`;
						await expectRefused(
							await request(
								action,
								{
									method: 'POST',
									headers: {
										accept: 'application/json',
										'content-type': 'application/x-www-form-urlencoded',
										'x-sveltekit-action': 'true'
									},
									body: new URLSearchParams({ id: randomUUID(), ids: randomUUID() })
								},
								cookie
							),
							`POST ${action}`,
							signedIn
						);
					}
				}
			}
		});

		it(`refuses ${who} on every admin endpoint`, async () => {
			const cookie = signedIn ? contributorCookie : '';
			for (const { path, methods } of routes.endpoints) {
				for (const target of [path, encoded(path)]) {
					for (const method of methods) {
						await expectRefused(
							await request(target, { method }, cookie),
							`${method} ${target}`,
							signedIn
						);
					}
				}
			}
		});
	}
});
