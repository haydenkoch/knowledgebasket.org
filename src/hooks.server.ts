import { isRedirect, type Handle, type HandleServerError } from '@sveltejs/kit';
import { withDatabase } from '$lib/server/db';
import { building, dev } from '$app/environment';
import { env as publicEnv } from '$env/dynamic/public';
import { auth, googleAuthEnabled } from '$lib/server/auth';
import { decodedPathname, guardAdminRequest, isAdminPath } from '$lib/server/access-control';
import { captureServerError } from '$lib/server/observability';
import { assertProductionRuntimeConfig } from '$lib/server/runtime-config';
import { getServerRobotsDirective } from '$lib/server/seo';
import { POSTHOG_DEFAULT_HOST } from '$lib/insights/catalog';
import { svelteKitHandler } from 'better-auth/svelte-kit';

function telemetryOrigin(value: string | undefined): string | null {
	if (!value?.trim()) return null;

	try {
		return new URL(value).origin;
	} catch {
		return null;
	}
}

function posthogAssetOrigin(value: string | undefined): string | null {
	const origin = telemetryOrigin(value);
	if (!origin) return null;

	try {
		const parsed = new URL(origin);
		const match = parsed.hostname.match(/^([a-z0-9-]+?)(?:-assets)?\.i\.posthog\.com$/i);
		if (!match) return null;
		parsed.hostname = `${match[1]}-assets.i.posthog.com`;
		return parsed.origin;
	} catch {
		return null;
	}
}

function pushIfMissing(target: string[], value: string | null): void {
	if (value && !target.includes(value)) target.push(value);
}

if (!building && !dev) {
	assertProductionRuntimeConfig();
}

function allowsSameOriginEmbedding(pathname: string | undefined): boolean {
	if (!pathname) return false;

	return (
		pathname.startsWith('/uploads/') ||
		pathname.startsWith('/resources/') ||
		/^\/toolbox\/[^/]+\/preview\/?$/.test(pathname)
	);
}

function buildContentSecurityPolicy(pathname?: string, nonce?: string): string {
	const connectSrc = [
		"'self'",
		'https://photon.komoot.io',
		'https://geocoding.geo.census.gov',
		'https://api.mapbox.com',
		'https://events.mapbox.com'
	];
	const imgSrc = ["'self'", 'data:', 'blob:', 'https:'];
	const posthogHost =
		publicEnv.PUBLIC_POSTHOG_HOST?.trim() ||
		(publicEnv.PUBLIC_POSTHOG_KEY?.trim() ? POSTHOG_DEFAULT_HOST : undefined);

	const sentryOrigin = telemetryOrigin(publicEnv.PUBLIC_SENTRY_DSN);
	pushIfMissing(connectSrc, sentryOrigin);

	const posthogOrigin = telemetryOrigin(posthogHost);
	const posthogAssetsOrigin = posthogAssetOrigin(posthogHost);
	pushIfMissing(connectSrc, posthogOrigin);
	pushIfMissing(connectSrc, posthogAssetsOrigin);

	const publicAssetOrigin = telemetryOrigin(publicEnv.PUBLIC_ASSET_BASE_URL);
	pushIfMissing(imgSrc, publicAssetOrigin);

	if (dev) {
		connectSrc.push('ws:', 'wss:', 'http://localhost:*', 'http://127.0.0.1:*', 'http://0.0.0.0:*');
	}

	const scriptSrc = ["'self'"];
	if (nonce) {
		scriptSrc.push(`'nonce-${nonce}'`);
	}
	pushIfMissing(scriptSrc, posthogAssetsOrigin);
	if (dev) {
		scriptSrc.push("'unsafe-inline'");
		scriptSrc.push("'unsafe-eval'");
	}

	const formAction = ["'self'"];
	if (googleAuthEnabled) {
		formAction.push('https://accounts.google.com');
	}

	const frameAncestors = allowsSameOriginEmbedding(pathname) ? "'self'" : "'none'";

	return [
		"default-src 'self'",
		`script-src ${scriptSrc.join(' ')}`,
		"script-src-attr 'none'",
		"worker-src 'self' blob:",
		"style-src 'self' 'unsafe-inline' https://use.typekit.net https://p.typekit.net",
		"font-src 'self' data: https://use.typekit.net https://p.typekit.net",
		`img-src ${imgSrc.join(' ')}`,
		`connect-src ${connectSrc.join(' ')}`,
		"object-src 'none'",
		`frame-ancestors ${frameAncestors}`,
		"base-uri 'self'",
		`form-action ${formAction.join(' ')}`,
		"manifest-src 'self'"
	].join('; ');
}

function applySecurityHeaders(response: Response, pathname?: string, nonce?: string): Response {
	response.headers.set('Content-Security-Policy', buildContentSecurityPolicy(pathname, nonce));
	response.headers.set(
		'Permissions-Policy',
		'camera=(), microphone=(), geolocation=(), payment=(), usb=(), midi=(), autoplay=(self), fullscreen=(self), clipboard-read=(), clipboard-write=(self)'
	);
	response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	response.headers.set('X-Content-Type-Options', 'nosniff');

	if (!dev) {
		response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
	}

	// A kept copy would show staff pages after signing out, or ask someone signed in to sign in.
	if (pathname && isAdminPath(pathname) && !response.headers.has('Cache-Control')) {
		response.headers.set('Cache-Control', 'private, no-store');
	}

	const robotsDirective = pathname ? getServerRobotsDirective(pathname) : null;
	if (robotsDirective && !response.headers.has('X-Robots-Tag')) {
		response.headers.set('X-Robots-Tag', robotsDirective);
	}

	return response;
}

function generateCspNonce(): string {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}

const handleBetterAuth: Handle = async ({ event, resolve }) => {
	const cspNonce = generateCspNonce();
	// Decoded like SvelteKit's router, so `/%61uth/login` cannot skip path checks.
	const pathname = decodedPathname(event.url);
	// One edge counter covers both form actions and direct authentication APIs.
	if (!dev && event.request.method === 'POST' && /^\/(?:api\/)?auth\//.test(pathname)) {
		const limiter = event.platform?.env.AUTH_LIMIT;
		if (!limiter)
			return applySecurityHeaders(new Response('Authentication unavailable', { status: 503 }));
		const { success } = await limiter.limit({ key: event.getClientAddress() });
		if (!success)
			return applySecurityHeaders(
				new Response('Too many requests', {
					status: 429,
					headers: { 'Retry-After': '60', 'Cache-Control': 'no-store' }
				})
			);
	}
	const session = await auth.api.getSession({ headers: event.request.headers });

	if (session) {
		event.locals.session = session.session;
		event.locals.user = session.user;
	}

	const url = event.url.toString();
	if (url.includes('/api/auth/')) {
		const { isAuthPath } = await import('better-auth/svelte-kit');
		const matched = isAuthPath(url, auth.options);
		if (matched) {
			return applySecurityHeaders(await auth.handler(event.request), pathname, cspNonce);
		}
	}

	let adminGuardResponse: Response | null;
	try {
		adminGuardResponse = guardAdminRequest(event);
	} catch (refusal) {
		// SvelteKit answers a page address with a bare redirect, which the browser may keep.
		if (!isRedirect(refusal) || event.isDataRequest) throw refusal;
		adminGuardResponse = new Response(null, {
			status: refusal.status,
			headers: { location: refusal.location }
		});
	}
	if (adminGuardResponse) {
		return applySecurityHeaders(adminGuardResponse, pathname, cspNonce);
	}

	const resolveWithNonce: typeof resolve = (ev, opts) =>
		resolve(ev, {
			...opts,
			transformPageChunk: ({ html, done }) => {
				const chained = opts?.transformPageChunk?.({ html, done });
				const apply = (input: string) =>
					input.replace(/<script(?=[\s>])/g, `<script nonce="${cspNonce}"`);
				if (chained && typeof (chained as Promise<string>).then === 'function') {
					return (chained as Promise<string | undefined>).then((value) =>
						value == null ? apply(html) : apply(value)
					);
				}
				return apply((chained as string | undefined) ?? html);
			}
		});

	const response = await svelteKitHandler({
		event,
		resolve: resolveWithNonce,
		auth,
		building
	});
	return applySecurityHeaders(response, pathname, cspNonce);
};

export const handle: Handle = async (input) => {
	// Public media needs neither a session lookup nor a database connection.
	if (input.event.route.id === '/uploads/[...path]') {
		return applySecurityHeaders(await input.resolve(input.event), decodedPathname(input.event.url));
	}
	return withDatabase(async () => handleBetterAuth(input));
};

export const handleError: HandleServerError = async ({ error, event, status, message }) => {
	await captureServerError('request.unhandled', error, {
		// The route id, not the pathname: invite and calendar-feed paths carry tokens.
		route: event.route.id,
		method: event.request.method,
		status,
		message
	});
	return { message };
};
