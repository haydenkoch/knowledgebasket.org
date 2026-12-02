import { randomBytes } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { error, redirect, type RequestEvent, type ResolveOptions } from '@sveltejs/kit';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { user } from '$lib/server/db/auth.schema';
import { wordpressIdentities } from '$lib/server/db/schema/wordpress';
import { guardAdminRequest } from '$lib/server/access-control';
import {
	createWordPressLoginState,
	matchesWordPressState,
	safeWordPressReturnPath,
	signWordPressRequest
} from './wordpress-protocol';

const SESSION_COOKIE = '__Host-kb-wordpress';
const STATE_COOKIE = '__Host-kb-login-state';
const cookieOptions = { path: '/', httpOnly: true, secure: true, sameSite: 'lax' as const };
export const usesWordPressAuth = () => env.AUTH_PROVIDER === 'wordpress';
type WpUser = {
	wordpressId: number;
	legacyId: string | null;
	email: string;
	name: string;
	role: string;
	createdAt: string;
};
type AuthResult = { cookie?: string; expires: number; user: WpUser };

function configuration() {
	const origin = new URL(env.ORIGIN ?? '');
	const admin = new URL(env.CMS_ADMIN_URL ?? '');
	const internal = new URL(env.CMS_INTERNAL_URL ?? '');
	const secret = env.CMS_SECRET ?? '';
	const site = env.CMS_SITE_ID ?? '';
	if (
		origin.protocol !== 'https:' ||
		admin.protocol !== 'https:' ||
		!/^[a-z0-9-]{1,60}$/.test(site) ||
		secret.length < 32
	) {
		throw error(503, 'WordPress authentication is not configured.');
	}
	if (
		internal.protocol !== 'https:' &&
		!(
			internal.protocol === 'http:' &&
			['localhost', '127.0.0.1', '[::1]'].includes(internal.hostname)
		)
	) {
		throw error(503, 'WordPress service transport must use HTTPS.');
	}
	return { origin, admin, internal, secret, site };
}

async function service(action: 'exchange' | 'session' | 'logout', payload: Record<string, string>) {
	const config = configuration();
	const route = `/kb/v1/auth/${action}`;
	const body = JSON.stringify(payload);
	const timestamp = Math.floor(Date.now() / 1000).toString();
	const nonce = randomBytes(32).toString('hex');
	let response: Response;
	try {
		response = await fetch(new URL(`/wp-json${route}`, config.internal), {
			method: 'POST',
			redirect: 'error',
			signal: AbortSignal.timeout(5000),
			headers: {
				'content-type': 'application/json',
				'x-kb-timestamp': timestamp,
				'x-kb-nonce': nonce,
				'x-kb-signature': signWordPressRequest(route, body, config.secret, timestamp, nonce)
			},
			body
		});
	} catch {
		throw error(503, 'WordPress authentication is temporarily unavailable.');
	}
	if (response.status === 401 || response.status === 403) return null;
	if (!response.ok) throw error(503, 'WordPress authentication is temporarily unavailable.');
	return (await response.json()) as AuthResult;
}

function validateIdentity(result: AuthResult) {
	const value = result?.user;
	if (
		!value ||
		!Number.isSafeInteger(value.wordpressId) ||
		value.wordpressId < 1 ||
		!['admin', 'moderator', 'contributor'].includes(value.role) ||
		typeof value.email !== 'string' ||
		typeof value.name !== 'string' ||
		!Number.isFinite(result.expires) ||
		result.expires * 1000 <= Date.now()
	) {
		throw error(401, 'Invalid WordPress session.');
	}
	return value;
}

async function mapIdentity(result: AuthResult) {
	const identity = validateIdentity(result);
	const { site } = configuration();
	return db.transaction(async (tx) => {
		const mapping = (
			await tx
				.select()
				.from(wordpressIdentities)
				.where(
					and(
						eq(wordpressIdentities.site, site),
						eq(wordpressIdentities.wordpressId, identity.wordpressId)
					)
				)
		)[0];
		if (!mapping && identity.legacyId)
			throw error(
				409,
				'This existing account needs its reviewed migration mapping before sign-in.'
			);
		const id = mapping?.userId ?? `wp:${site}:${identity.wordpressId}`;
		const collision = (
			await tx
				.select({ id: user.id })
				.from(user)
				.where(sql`lower(${user.email}) = lower(${identity.email})`)
		)[0];
		if (collision && collision.id !== id)
			throw error(
				409,
				'An existing account requires migration before sign-in. No accounts were merged.'
			);
		const current = (await tx.select().from(user).where(eq(user.id, id)))[0];
		if (current?.banned) throw error(403, 'This account is disabled.');
		await tx
			.insert(user)
			.values({
				id,
				name: identity.name,
				email: identity.email,
				role: identity.role,
				emailVerified: false
			})
			.onConflictDoUpdate({
				target: user.id,
				set: {
					name: identity.name,
					email: identity.email,
					role: identity.role,
					updatedAt: new Date()
				}
			});
		if (!mapping) {
			await tx
				.insert(wordpressIdentities)
				.values({ site, wordpressId: identity.wordpressId, userId: id })
				.onConflictDoNothing();
			const actual = (
				await tx
					.select()
					.from(wordpressIdentities)
					.where(
						and(
							eq(wordpressIdentities.site, site),
							eq(wordpressIdentities.wordpressId, identity.wordpressId)
						)
					)
			)[0];
			if (actual?.userId !== id)
				throw error(409, 'Account mapping changed. Please restart sign-in.');
		}
		return (await tx.select().from(user).where(eq(user.id, id)))[0];
	});
}

function privateResponse(response: Response) {
	response.headers.set('Cache-Control', 'private, no-store');
	response.headers.set('Referrer-Policy', 'no-referrer');
	return response;
}

function authCookieResponse(
	event: RequestEvent,
	response: Response,
	name: string,
	value: string,
	options: { maxAge?: number; expires?: Date } = {}
) {
	// A hook response bypasses resolve(), where SvelteKit normally attaches queued cookies.
	response.headers.append(
		'Set-Cookie',
		event.cookies.serialize(name, value, { ...cookieOptions, ...options })
	);
	return response;
}

function logoutResponse(event: RequestEvent, unavailable = false) {
	// SvelteKit enhanced forms expect an ActionResult, not a followed HTML redirect.
	const enhanced = event.request.headers.get('x-sveltekit-action') === 'true';
	const message =
		'Signed out of this browser. WordPress session revocation could not be confirmed. Sign out in WordPress too.';
	const response = privateResponse(
		unavailable
			? new Response(
					enhanced ? JSON.stringify({ type: 'error', status: 503, error: { message } }) : message,
					{ status: 503, headers: { 'Content-Type': enhanced ? 'application/json' : 'text/plain' } }
				)
			: enhanced
				? new Response(JSON.stringify({ type: 'redirect', status: 303, location: '/' }), {
						headers: { 'Content-Type': 'application/json' }
					})
				: new Response(null, { status: 303, headers: { Location: '/' } })
	);
	authCookieResponse(event, response, SESSION_COOKIE, '', { maxAge: 0 });
	return authCookieResponse(event, response, STATE_COOKIE, '', { maxAge: 0 });
}

function checkOrigin(event: RequestEvent) {
	if (event.request.headers.get('origin') !== configuration().origin.origin)
		throw error(403, 'Cross-origin account request rejected.');
}

export async function handleWordPressRequest(
	event: RequestEvent,
	resolve: (event: RequestEvent, options?: ResolveOptions) => Response | Promise<Response>
): Promise<Response> {
	const config = configuration();
	const path = event.url.pathname;
	if (path.startsWith('/auth/') || path.startsWith('/api/wordpress/')) {
		event.setHeaders({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
	}
	if (path.startsWith('/api/auth/')) throw error(410, 'Authentication is managed by WordPress.');
	const safeMethod = event.request.method === 'GET' || event.request.method === 'HEAD';

	if (path === '/api/wordpress/callback') {
		if (!safeMethod) throw error(405, 'Method not allowed.');
		const raw = event.cookies.get(STATE_COOKIE);
		event.cookies.delete(STATE_COOKIE, { path: '/' });
		let state: ReturnType<typeof createWordPressLoginState>;
		try {
			state = JSON.parse(raw ?? 'null');
		} catch {
			throw error(400, 'Invalid login state.');
		}
		if (
			!state ||
			!Number.isFinite(state.createdAt) ||
			Date.now() - state.createdAt > 600_000 ||
			state.createdAt > Date.now() ||
			typeof state.verifier !== 'string' ||
			!matchesWordPressState(event.url.searchParams.get('state'), state.state)
		) {
			throw error(400, 'Login expired or did not originate in this browser. Start sign-in again.');
		}
		const result = await service('exchange', {
			code: event.url.searchParams.get('code') ?? '',
			verifier: state.verifier
		});
		if (!result?.cookie || result.cookie.length > 4096)
			throw error(401, 'Login code expired or was already used.');
		await mapIdentity(result);
		const response = privateResponse(
			new Response(null, {
				status: 303,
				headers: { Location: safeWordPressReturnPath(state.returnTo) }
			})
		);
		authCookieResponse(event, response, SESSION_COOKIE, result.cookie, {
			expires: new Date(result.expires * 1000)
		});
		return authCookieResponse(event, response, STATE_COOKIE, '', { maxAge: 0 });
	}

	if (path === '/auth/login' || path === '/api/wordpress/login') {
		if (!safeMethod) {
			checkOrigin(event);
			throw redirect(303, '/auth/login');
		}
		const state = createWordPressLoginState(event.url.searchParams.get('redirect'));
		const destination = new URL('admin-post.php', config.admin);
		destination.search = new URLSearchParams({
			action: 'kb_authorize',
			state: state.state,
			challenge: state.challenge
		}).toString();
		return authCookieResponse(
			event,
			privateResponse(new Response(null, { status: 303, headers: { Location: destination.href } })),
			STATE_COOKIE,
			JSON.stringify(state),
			{ maxAge: 600 }
		);
	}

	if (path === '/auth/logout') {
		if (event.request.method !== 'POST') throw error(405, 'Sign out using the sign-out button.');
		checkOrigin(event);
		const cookie = event.cookies.get(SESSION_COOKIE);
		// Clear browser access even when the backend is temporarily unavailable.
		event.cookies.delete(SESSION_COOKIE, { path: '/' });
		event.cookies.delete(STATE_COOKIE, { path: '/' });
		try {
			if (cookie) await service('logout', { cookie });
		} catch {
			return logoutResponse(event, true);
		}
		return logoutResponse(event);
	}

	const authScreens: Record<string, string> = {
		'/auth/register': 'register',
		'/auth/forgot-password': 'lostpassword',
		'/auth/reset-password': 'lostpassword',
		'/auth/verify-email': 'lostpassword'
	};
	if (authScreens[path]) {
		if (!safeMethod) {
			checkOrigin(event);
			throw redirect(303, path);
		}
		const destination = new URL('/wp-login.php', config.admin);
		destination.searchParams.set('action', authScreens[path]);
		return privateResponse(
			new Response(null, { status: 303, headers: { Location: destination.href } })
		);
	}
	if (path.startsWith('/auth/') && path !== '/auth/unauthorized')
		throw error(410, 'Use WordPress sign-in.');

	const cookie = event.cookies.get(SESSION_COOKIE);
	if (cookie) {
		const result = await service('session', { cookie });
		if (result) event.locals.user = await mapIdentity(result);
		else event.cookies.delete(SESSION_COOKIE, { path: '/' });
	}
	const denied = guardAdminRequest(event);
	if (denied) {
		if (cookie && !event.locals.user)
			authCookieResponse(event, denied, SESSION_COOKIE, '', { maxAge: 0 });
		return privateResponse(denied);
	}
	if (path === '/account' && !safeMethod) {
		checkOrigin(event);
		throw error(
			409,
			'Profile editing is managed in WordPress during migration. Use account settings.'
		);
	}
	if (path === '/account/settings' || path.startsWith('/admin/users')) {
		if (!event.locals.user) throw redirect(303, '/auth/login');
		if (!safeMethod) {
			checkOrigin(event);
			throw error(409, 'Manage this account in WordPress.');
		}
		if (path.startsWith('/admin/users') && event.locals.user.role !== 'admin')
			throw error(403, 'Administrator access required.');
		const destination = new URL(
			path.startsWith('/admin/users') ? 'users.php' : 'profile.php',
			config.admin
		);
		return privateResponse(
			new Response(null, { status: 303, headers: { Location: destination.href } })
		);
	}
	// Legacy deletion/export operates only on Postgres. Do not imply it covers WordPress.
	if (path.startsWith('/account/privacy') || path.startsWith('/api/account')) {
		throw error(
			503,
			'Account privacy operations are temporarily paused during the local WordPress migration.'
		);
	}
	const response = await resolve(event);
	return cookie || path.startsWith('/account') || path.startsWith('/admin')
		? privateResponse(response)
		: response;
}
