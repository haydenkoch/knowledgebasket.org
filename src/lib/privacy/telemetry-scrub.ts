/**
 * What browser telemetry (Sentry and PostHog) may see.
 *
 * Token pages carry a live secret in their address (password reset, email verification,
 * organization invites, private calendar feeds), so nothing at all is reported from them.
 * Private pages (account, staff, sign-in) still report errors but are never recorded.
 * Everywhere else, addresses are sent without their query string or fragment, and any
 * token left in a path or a message is replaced before anything leaves the browser.
 */

const TOKEN_PATH = [
	/^\/auth\/reset-password(?:\/|$)/,
	/^\/auth\/verify-email(?:\/|$)/,
	/^\/org-invites\//,
	/^\/account\/calendar\/feed\//,
	/^\/api\/auth\//
];

// `/orgs` is an organization's own workspace: its team page lists member and invitee emails.
const PRIVATE_PREFIXES = ['/account', '/admin', '/auth', '/org-invites', '/orgs', '/api'];

const TOKEN_SEGMENTS = [
	/(\/org-invites\/)[^/?#\s"'<>]+/g,
	/(\/account\/calendar\/feed\/)[^/?#\s"'<>]+/g,
	/(\/api\/auth\/reset-password\/)[^/?#\s"'<>]+/g
];

const TOKEN_PARAMS =
	/([?&#](?:token|code|state|otp|key|secret|signature|sig|access_token|id_token|refresh_token|callbackURL|redirect|redirectTo|returnTo)=)[^&#\s"'<>]*/gi;

const MAX_DEPTH = 20;

/** The page the browser is on now ('' outside a browser). */
export function currentLocation(): string {
	return typeof location === 'undefined' ? '' : location.href;
}

/**
 * Decodes percent escapes the way routing and query parsing do, so `/org-%69nvites/<token>`
 * and `?%74oken=` are matched as the pages and parameters they reach (`%25` stays as is).
 */
function decodeEscapes(value: string): string {
	return value.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
		try {
			return run.split(/%25/i).map(decodeURI).join('%25');
		} catch {
			return run;
		}
	});
}

/** The path as the server routes it (see decodedPathname in access-control). */
function pathOf(location: string): string {
	try {
		return decodeEscapes(new URL(location, 'http://local.invalid').pathname);
	} catch {
		return decodeEscapes(location);
	}
}

/** A page whose address carries a live secret: no telemetry at all. */
export function isTokenPage(location: string): boolean {
	const path = pathOf(location);
	return TOKEN_PATH.some((pattern) => pattern.test(path));
}

/** A page that may report errors but is never recorded by session replay. */
export function isPrivatePage(location: string): boolean {
	const path = pathOf(location);
	return (
		isTokenPage(path) ||
		PRIVATE_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
	);
}

/**
 * Decodes every layer of percent escapes. A path wrapped in a parameter (the sign-in page's
 * `?redirect=` holds the invite address, itself maybe encoded) is decoded once per layer before
 * it is routed, so `%2569` must be matched as the `i` it finally becomes.
 */
function decodeAllLayers(value: string): string {
	let out = value;
	for (let layer = 0; layer < 5; layer += 1) {
		// decodeURIComponent, unlike routing's decodeURI, also turns `%2F` and `%3F` back into
		// the `/` and `?` that the wrapped address had.
		const next = out.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
			try {
				return decodeURIComponent(run);
			} catch {
				return run;
			}
		});
		if (next === out) break;
		out = next;
	}
	return out;
}

/** Replaces tokens in paths and in sensitive query values anywhere in a string. */
export function scrubTelemetryText(value: string): string {
	let out = decodeAllLayers(value);
	for (const pattern of TOKEN_SEGMENTS) out = out.replace(pattern, '$1[token]');
	return out.replace(TOKEN_PARAMS, '$1[redacted]');
}

/** An address without its query string or fragment, with path tokens replaced. */
export function scrubTelemetryUrl(value: string): string {
	return scrubTelemetryText(value.split(/[?#]/, 1)[0]);
}

const URL_KEYS = new Set([
	'url',
	'href',
	'urls',
	'from',
	'to',
	'referer',
	'referrer',
	'http.url',
	'url.full',
	'lcp.url',
	'$current_url',
	'$referrer',
	'$initial_referrer',
	'$initial_current_url',
	'$session_entry_url',
	'$session_entry_referrer',
	'$prev_pageview_pathname',
	'$pathname',
	'$initial_pathname'
]);

/** Deep copy of a telemetry payload with every address and token scrubbed. */
export function scrubTelemetryValue<T>(value: T, depth = 0, key = ''): T {
	if (typeof value === 'string') {
		return (
			URL_KEYS.has(key.toLowerCase()) ? scrubTelemetryUrl(value) : scrubTelemetryText(value)
		) as T;
	}
	if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) return value;
	if (Array.isArray(value)) {
		return value.map((item) => scrubTelemetryValue(item, depth + 1, key)) as T;
	}
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
		if (k === 'query_string' || k === 'cookies') continue;
		out[k] = scrubTelemetryValue(v, depth + 1, k);
	}
	return out as T;
}

type TelemetryEvent = { type?: string; urls?: unknown };

/**
 * Sentry event filter, used for errors, transactions, feedback and replay events alike.
 * Drops everything sent from a token page, and replay events from private pages.
 */
export function filterSentryEvent<T extends TelemetryEvent>(event: T, location: string): T | null {
	if (isTokenPage(location)) return null;
	if (event.type === 'replay_event') {
		if (isPrivatePage(location)) return null;
		if (Array.isArray(event.urls)) {
			event = {
				...event,
				urls: event.urls.filter((url) => typeof url !== 'string' || !isPrivatePage(url))
			};
		}
	}
	return scrubTelemetryValue(event);
}

/** Sentry breadcrumb filter: nothing from token pages, and no tokens in what is kept. */
export function filterSentryBreadcrumb<T>(breadcrumb: T, location: string): T | null {
	if (isTokenPage(location)) return null;
	return scrubTelemetryValue(breadcrumb);
}

type AnalyticsEvent = { event?: string; properties?: unknown; $set?: unknown; $set_once?: unknown };

/** PostHog `before_send`: nothing from token pages, no recording of private pages. */
export function filterAnalyticsEvent<T extends AnalyticsEvent>(
	event: T | null,
	location: string
): T | null {
	if (!event || isTokenPage(location)) return null;
	if (event.event === '$snapshot' && isPrivatePage(location)) return null;
	return scrubTelemetryValue(event);
}
