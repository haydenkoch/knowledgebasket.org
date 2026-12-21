import type { Handle, HandleServerError, ServerInit } from '@sveltejs/kit';
import { sequence } from '@sveltejs/kit/hooks';
import * as Sentry from '@sentry/sveltekit';
import { building, dev } from '$app/environment';
import { env as privateEnv } from '$env/dynamic/private';
import { env as publicEnv } from '$env/dynamic/public';
import { auth, googleAuthEnabled } from '$lib/server/auth';
import { guardAdminRequest } from '$lib/server/access-control';
import { captureServerError } from '$lib/server/observability';
import { contentExpiryEnabled, startContentExpirySweep } from '$lib/server/content-expiry';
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

export const init: ServerInit = () => {
	// Close expired jobs and funding on a timer once CONTENT_EXPIRY_SWEEP=on.
	// Dev keeps seeded data as-is.
	if (building || dev || !contentExpiryEnabled()) return;
	startContentExpirySweep();
};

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
	const session = await auth.api.getSession({ headers: event.request.headers });

	if (session) {
		event.locals.session = session.session;
		event.locals.user = session.user;

		Sentry.setUser({
			id: session.user.id,
			email: session.user.email ?? undefined,
			username: session.user.name ?? undefined
		});
	} else {
		Sentry.setUser(null);
	}

	const url = event.url.toString();
	if (url.includes('/api/auth/')) {
		const { isAuthPath } = await import('better-auth/svelte-kit');
		const matched = isAuthPath(url, auth.options);
		if (matched) {
			return applySecurityHeaders(await auth.handler(event.request), event.url.pathname, cspNonce);
		}
	}

	const adminGuardResponse = guardAdminRequest(event);
	if (adminGuardResponse) {
		return applySecurityHeaders(adminGuardResponse, event.url.pathname, cspNonce);
	}

	Sentry.setTag('runtime', 'railway');
	if (privateEnv.RAILWAY_ENVIRONMENT_NAME) {
		Sentry.setTag('railway.environment', privateEnv.RAILWAY_ENVIRONMENT_NAME);
	}
	if (privateEnv.RAILWAY_DEPLOYMENT_ID) {
		Sentry.setTag('railway.deployment_id', privateEnv.RAILWAY_DEPLOYMENT_ID);
	}
	if (privateEnv.RAILWAY_SERVICE_NAME) {
		Sentry.setTag('railway.service', privateEnv.RAILWAY_SERVICE_NAME);
	}
	if (event.route.id) {
		Sentry.setTag('sveltekit.route_id', event.route.id);
	}
	Sentry.setTag('request.method', event.request.method);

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
	return applySecurityHeaders(response, event.url.pathname, cspNonce);
};

export const handle: Handle = sequence(Sentry.sentryHandle(), handleBetterAuth);

export const handleError: HandleServerError = Sentry.handleErrorWithSentry(
	({ error, event, status, message }) => {
		void captureServerError(
			'request.unhandled',
			// Database and framework errors can carry invite codes or paths in their
			// message and stack, so the log keeps only the error's name.
			Object.assign(new Error(message), {
				name: error instanceof Error ? error.name : 'Error',
				stack: undefined
			}),
			{
				// The route ID, because some paths contain invite or feed tokens.
				path: event.route.id ?? 'unmatched',
				method: event.request.method,
				status,
				message
			},
			{
				reportToSentry: false
			}
		);

		return {
			message
		};
	}
);
