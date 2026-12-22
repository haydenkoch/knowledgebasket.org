const REDACTED = '[REDACTED]';
const TRUNCATED = '[TRUNCATED]';
const MAX_SANITIZE_DEPTH = 5;
const MAX_STRING_LENGTH = 2048;

const SENSITIVE_FIELD_PATTERN =
	/(^|[-_.])(authorization|cookie|set-cookie|password|passwd|secret|token|api[-_.]?key|session|client[-_.]?secret|refresh[-_.]?token|access[-_.]?token|email|query|body)($|[-_.])/i;
const URL_SENSITIVE_PARAM_PATTERN =
	/([?&](?:access_token|token|secret|api_key|email|code)=)[^&]+/gi;

export const SENTRY_CLIENT_IGNORED_ERRORS = [
	'ResizeObserver loop limit exceeded',
	'ResizeObserver loop completed with undelivered notifications'
] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return Object.prototype.toString.call(value) === '[object Object]';
}

function isSensitiveKey(key: string | undefined): boolean {
	return key ? SENSITIVE_FIELD_PATTERN.test(key) : false;
}

function sanitizeString(value: string): string {
	const clipped =
		value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)} ${TRUNCATED}` : value;

	return clipped.replace(URL_SENSITIVE_PARAM_PATTERN, '$1[REDACTED]');
}

export function configuredBoolean(value: string | undefined, fallback = false): boolean {
	if (!value) return fallback;

	switch (value.trim().toLowerCase()) {
		case '1':
		case 'true':
		case 'yes':
		case 'on':
			return true;
		case '0':
		case 'false':
		case 'no':
		case 'off':
			return false;
		default:
			return fallback;
	}
}

export function configuredSampleRate(value: string | undefined, fallback: number): number {
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : fallback;
}

export function sanitizeSentryValue(value: unknown, key?: string, depth = 0): unknown {
	if (isSensitiveKey(key)) {
		return REDACTED;
	}

	if (depth >= MAX_SANITIZE_DEPTH) {
		return TRUNCATED;
	}

	if (typeof value === 'string') {
		return sanitizeString(value);
	}

	if (Array.isArray(value)) {
		return value.map((entry) => sanitizeSentryValue(entry, key, depth + 1));
	}

	if (value instanceof Date) {
		return value.toISOString();
	}

	if (isPlainObject(value)) {
		return Object.fromEntries(
			Object.entries(value).map(([entryKey, entryValue]) => [
				entryKey,
				sanitizeSentryValue(entryValue, entryKey, depth + 1)
			])
		);
	}

	return value;
}

export function sanitizeSentryAttributes(
	attributes: Record<string, unknown> = {}
): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(attributes).map(([key, value]) => [key, sanitizeSentryValue(value, key)])
	);
}

// Routes whose path carries a private code: an invite code or a personal
// calendar feed code. Keep this list in step with `src/routes`.
const PRIVATE_CODE_ROUTES = ['org-invites', 'account/calendar/feed'];
// A percent sign, itself percent-encoded any number of times (as inside a
// redirect parameter that was encoded again).
const ESCAPE = '%(?:25)*';
const PATH_SLASH = `(?:/|${ESCAPE}2F)`;
// One path segment. Percent escapes belong to it unless they stand for a
// character that ends a path segment: / ? & #.
const PATH_SEGMENT = `(?:%(?!(?:25)*(?:2F|3F|26|23))(?:25)*[0-9A-F]{2}|[^/?#&%\\s"'\`\\\\<>),])+`;
const PRIVATE_CODE_PLACEHOLDER = '[token]';
// Issued codes are 64 hex characters. Only such a value is removed from the
// rest of the payload, so an odd path segment (or a trace id or release hash
// that happens to sit in the path) can never blank out unrelated text.
const ISSUED_CODE_PATTERN = /^[0-9a-f]{64}$/i;
const MAX_DECODE_ROUNDS = 8;
const FAILED_QUERY_MARKER = 'Failed query: ';
const FAILED_QUERY_PARAMS = /\\?\nparams: |\\nparams: /;

/** Matches `text` as written or with any of its characters percent-encoded. */
function anyEncodingOf(text: string): string {
	return [...text]
		.map((char) => {
			if (char === '/') return PATH_SLASH;
			const escapes = [...new Set([char.toLowerCase(), char.toUpperCase()])].map((form) =>
				form.charCodeAt(0).toString(16)
			);
			const literal = char.replace(/[^0-9a-z]/gi, '\\$&');
			return `(?:${literal}|${ESCAPE}(?:${escapes.join('|')}))`;
		})
		.join('');
}

const PRIVATE_CODE_PATHS = PRIVATE_CODE_ROUTES.map(
	(route) =>
		new RegExp(`(${PATH_SLASH}${anyEncodingOf(route)}${PATH_SLASH})(${PATH_SEGMENT})`, 'gi')
);

function isJsonObject(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null) return false;
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function decodedForms(segment: string): string[] {
	const forms = [segment];
	let current = segment;
	for (let round = 0; round < MAX_DECODE_ROUNDS; round += 1) {
		let decoded: string;
		try {
			decoded = decodeURIComponent(current);
		} catch {
			break;
		}
		if (decoded === current) break;
		forms.push(decoded);
		current = decoded;
	}
	return forms;
}

function collectIssuedCodes(value: unknown, codes: Set<string>, seen: WeakSet<object>): void {
	if (typeof value === 'string') {
		for (const pattern of PRIVATE_CODE_PATHS) {
			for (const match of value.matchAll(pattern)) {
				for (const form of decodedForms(match[2])) {
					if (ISSUED_CODE_PATTERN.test(form)) codes.add(form.toLowerCase());
				}
			}
		}
		return;
	}
	if ((!Array.isArray(value) && !isJsonObject(value)) || seen.has(value)) return;
	seen.add(value);
	for (const entry of Object.values(value)) collectIssuedCodes(entry, codes, seen);
}

function cutFailedQueryParams(text: string): string {
	const start = text.indexOf(FAILED_QUERY_MARKER);
	if (start === -1) return text;
	const params = FAILED_QUERY_PARAMS.exec(text.slice(start));
	if (!params) return text;
	return `${text.slice(0, start + params.index + params[0].length)}${REDACTED}`;
}

function scrubString(text: string, codes: RegExp[]): string {
	let scrubbed = cutFailedQueryParams(text);
	for (const code of codes) {
		scrubbed = scrubbed.replace(code, PRIVATE_CODE_PLACEHOLDER);
	}
	for (const pattern of PRIVATE_CODE_PATHS) {
		scrubbed = scrubbed.replace(pattern, `$1${PRIVATE_CODE_PLACEHOLDER}`);
	}
	return scrubbed;
}

// Returns the value itself when nothing in it changes, and a copy otherwise,
// so frozen or shared objects are never written to.
function scrubbedCopy(value: unknown, codes: RegExp[], done: WeakMap<object, unknown>): unknown {
	if (typeof value === 'string') return scrubString(value, codes);
	if (!Array.isArray(value) && !isJsonObject(value)) return value;
	if (done.has(value)) return done.get(value);

	const source = value as Record<string, unknown>;
	const copy = (
		Array.isArray(value) ? new Array(value.length) : Object.create(Object.getPrototypeOf(value))
	) as Record<string, unknown>;
	// Registered before its entries are visited, so a value that contains
	// itself ends up pointing at its own scrubbed copy.
	done.set(value, copy);

	let changed = false;
	for (const key of Object.keys(source)) {
		const next = scrubbedCopy(source[key], codes, done);
		if (next !== source[key]) changed = true;
		Object.defineProperty(copy, key, {
			value: next,
			writable: true,
			enumerable: true,
			configurable: true
		});
	}
	if (changed) return copy;
	done.set(value, value);
	return value;
}

/**
 * Removes private path codes from a Sentry event, log or span before it is
 * sent. The path segment is always replaced. A code shaped like an issued one
 * is also removed wherever else it appears in the same payload, however it is
 * encoded, such as in a database error message. Returns the payload itself
 * when nothing changed. Run it before any other clean-up that shortens or
 * blanks addresses, so it still sees the address the code came from.
 */
export function scrubPrivatePathCodes<T>(payload: T): T {
	const found = new Set<string>();
	collectIssuedCodes(payload, found, new WeakSet());
	const codes = [...found].map((code) => new RegExp(anyEncodingOf(code), 'gi'));
	return scrubbedCopy(payload, codes, new WeakMap()) as T;
}

/** True when the text holds a private path code, however it is encoded. */
export function hasPrivatePathCode(text: string): boolean {
	return scrubPrivatePathCodes(text) !== text;
}
