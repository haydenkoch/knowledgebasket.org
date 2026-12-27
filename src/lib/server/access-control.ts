import { error, json, redirect, type RequestEvent } from '@sveltejs/kit';
import { isUuid } from '$lib/server/uuid';

export const PRIVILEGED_ROLES = ['moderator', 'admin'] as const;
export type PrivilegedRole = (typeof PRIVILEGED_ROLES)[number];
export type PrivilegedUser = NonNullable<App.Locals['user']> & { role: PrivilegedRole };

type GuardableEvent = Pick<RequestEvent, 'locals' | 'request' | 'url' | 'route'>;

function isPrivilegedRole(role: string | undefined): role is PrivilegedRole {
	return PRIVILEGED_ROLES.includes(role as PrivilegedRole);
}

function isSafeMethod(method: string): boolean {
	return method === 'GET' || method === 'HEAD';
}

export function hasPrivilegedUser(
	user: App.Locals['user'] | null | undefined
): user is PrivilegedUser {
	return !!user && isPrivilegedRole(user.role);
}

export function requireAdminPageAccess(
	event: Pick<RequestEvent, 'locals' | 'url'>,
	loginRedirect = event.url.pathname + event.url.search
): PrivilegedUser {
	if (!event.locals.user) {
		throw redirect(303, `/auth/login?redirect=${encodeURIComponent(loginRedirect)}`);
	}
	if (!hasPrivilegedUser(event.locals.user)) {
		throw redirect(303, '/auth/unauthorized');
	}
	return event.locals.user;
}

export function requirePrivilegedApiUser(locals: App.Locals): PrivilegedUser {
	if (!locals.user) {
		throw error(401, 'Authentication required');
	}
	if (!hasPrivilegedUser(locals.user)) {
		throw error(403, 'Forbidden');
	}
	return locals.user;
}

export function requireAuthenticatedUser(locals: App.Locals): NonNullable<App.Locals['user']> {
	if (!locals.user) {
		throw error(401, 'Authentication required');
	}

	return locals.user;
}

/** The pathname as SvelteKit decodes it to match routes (`/%61dmin` routes to `/admin`). */
export function decodedPathname(url: URL): string {
	try {
		return url.pathname.split('%25').map(decodeURI).join('%25');
	} catch {
		return url.pathname;
	}
}

export function isAdminPath(path: string): boolean {
	return path === '/admin' || path.startsWith('/admin/');
}

function isAdminRequest(event: Pick<RequestEvent, 'route' | 'url'>): boolean {
	// Route groups such as `/(staff)/admin` do not appear in the URL.
	const routeId = event.route.id?.replace(/\/\([^/]+\)/g, '') || null;
	return (routeId !== null && isAdminPath(routeId)) || isAdminPath(decodedPathname(event.url));
}

/** Wraps an admin page load so it refuses non-staff even when the layout load is skipped. */
export function adminLoad<E extends Pick<RequestEvent, 'locals' | 'url'>, R>(
	load: (event: E) => R
): (event: E) => R {
	return (event) => {
		requireAdminPageAccess(event);
		// Every record's id is a UUID. The database fails on anything else instead of finding nothing.
		const { id } = (event as { params?: { id?: string } }).params ?? {};
		if (id !== undefined && !isUuid(id)) throw error(404, 'Not found');
		return load(event);
	};
}

/** Wraps admin form actions, which never run the layout load, so each refuses non-staff. */
export function adminActions<A extends Record<string, (event: never) => unknown>>(actions: A): A {
	return Object.fromEntries(
		Object.entries(actions).map(([name, action]) => [
			name,
			(event: { locals: App.Locals }) => {
				requirePrivilegedApiUser(event.locals);
				return action(event as never);
			}
		])
	) as unknown as A;
}

/** Pages only site admins use (directory records, claims, settings): moderators get a 403. */
export function siteAdminLoad<E extends Pick<RequestEvent, 'locals' | 'url'>, R>(
	load: (event: E) => R
): (event: E) => R {
	return adminLoad((event) => {
		if (event.locals.user?.role !== 'admin') throw error(403, 'Administrator access required.');
		return load(event);
	});
}

/** Form actions on site-admin pages: moderators get a 403 before any work. */
export function siteAdminActions<A extends Record<string, (event: never) => unknown>>(
	actions: A
): A {
	return adminActions(
		Object.fromEntries(
			Object.entries(actions).map(([name, action]) => [
				name,
				(event: { locals: App.Locals }) => {
					if (event.locals.user?.role !== 'admin')
						throw error(403, 'Administrator access required.');
					return action(event as never);
				}
			])
		) as unknown as A
	);
}

const signedOut = 'You are signed out. Sign in again in another tab, then try again here.';

/** Forms on admin pages read SvelteKit's own answer; anything else looks to them like success. */
function refusal(event: GuardableEvent, status: number, error: string, message: string): Response {
	return json(
		event.request.headers.has('x-sveltekit-action')
			? { type: 'error', error: { message } }
			: { error },
		{ status }
	);
}

export function guardAdminRequest(event: GuardableEvent): Response | null {
	if (!isAdminRequest(event)) {
		return null;
	}

	if (hasPrivilegedUser(event.locals.user)) {
		return null;
	}

	if (!event.locals.user) {
		if (isSafeMethod(event.request.method)) {
			throw redirect(
				303,
				`/auth/login?redirect=${encodeURIComponent(event.url.pathname + event.url.search)}`
			);
		}

		return refusal(event, 401, 'Authentication required', signedOut);
	}

	if (isSafeMethod(event.request.method)) {
		throw redirect(303, '/auth/unauthorized');
	}

	return refusal(event, 403, 'Forbidden', 'Your account can no longer make changes here.');
}
