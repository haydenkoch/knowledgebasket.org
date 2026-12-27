#!/usr/bin/env node
/**
 * Read-only launch check for a running Knowledge Basket site.
 *
 *   node scripts/launch-check.mjs <base-url> [options]
 *   pnpm launch:check https://staging.example.org --expect-platform cloudflare
 *
 * It only sends GET and HEAD requests, never signs in and never submits forms.
 * It never prints cookies, tokens or whole response bodies: privacy hits show the
 * URL, the pattern name and a masked sample. Exit 0 = no FAIL, 1 = a FAIL, 2 = usage.
 * Run with --help for the options.
 */
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { pathToFileURL } from 'node:url';

export const USAGE = `Usage: node scripts/launch-check.mjs <base-url> [options]

  --insecure                 accept a self-signed TLS certificate (local rehearsal only)
  --expect-platform <p>      cloudflare | any (default any)
  --max-pages <n>            pages to crawl (default 400)
  --concurrency <n>          parallel requests (default 4)
  --timeout-ms <n>           per-request timeout (default 15000)
  --forbid <regex>           extra privacy pattern; repeatable
  --hidden <path>            path that must stay hidden (404 or login); repeatable
  --search <term>            term that must return a result; repeatable (default: grant)
  --pdf <path>               PDF to range-test (default: first PDF link found)
  --old-link <path>          legacy path that must redirect to /uploads/ and load; repeatable
  --json <file>              also write results as JSON

Environment fallbacks: LAUNCH_CHECK_BASE_URL, LAUNCH_CHECK_INSECURE=1,
LAUNCH_CHECK_EXPECT_PLATFORM, LAUNCH_CHECK_MAX_PAGES, LAUNCH_CHECK_CONCURRENCY,
LAUNCH_CHECK_TIMEOUT_MS, LAUNCH_CHECK_JSON.`;

export class UsageError extends Error {}

const MAIN_PAGES = ['/', '/events', '/jobs', '/funding', '/red-pages', '/toolbox'];
const NONSENSE_TERM = 'qzxjvkw launchcheck';
const MISSING_LEGACY_KEY = '/kb-uploads/__launch-check-missing__.png';
// Never crawl these: machine endpoints, files, sign-in-only areas and anything that acts on GET.
const CRAWL_SKIP_PREFIXES = [
	'/api/',
	'/uploads/',
	'/resources/',
	'/kb-uploads/',
	'/admin',
	'/account',
	'/orgs',
	'/org-invites',
	'/auth/'
];
const FILE_EXTENSION =
	/\.(pdf|png|jpe?g|webp|gif|svg|avif|ico|xml|txt|ics|json|webmanifest|zip|csv)$/i;

function positiveInt(value, flag) {
	const n = Number(value);
	if (!Number.isInteger(n) || n < 1) throw new UsageError(`${flag} needs a positive integer`);
	return n;
}

/** Parse argv (without node and script) plus environment fallbacks. Throws UsageError. */
export function parseArgs(argv, env = {}) {
	const options = {
		baseUrl: env.LAUNCH_CHECK_BASE_URL || '',
		insecure: env.LAUNCH_CHECK_INSECURE === '1' || env.LAUNCH_CHECK_INSECURE === 'true',
		expectPlatform: env.LAUNCH_CHECK_EXPECT_PLATFORM || 'any',
		maxPages: env.LAUNCH_CHECK_MAX_PAGES
			? positiveInt(env.LAUNCH_CHECK_MAX_PAGES, 'max pages')
			: 400,
		concurrency: env.LAUNCH_CHECK_CONCURRENCY
			? positiveInt(env.LAUNCH_CHECK_CONCURRENCY, 'concurrency')
			: 4,
		timeoutMs: env.LAUNCH_CHECK_TIMEOUT_MS
			? positiveInt(env.LAUNCH_CHECK_TIMEOUT_MS, 'timeout')
			: 15000,
		forbid: [],
		hidden: [],
		search: [],
		pdf: null,
		oldLinks: [],
		json: env.LAUNCH_CHECK_JSON || null,
		help: false
	};
	const positional = [];
	for (let i = 0; i < argv.length; i++) {
		let arg = argv[i];
		let inline;
		if (arg.startsWith('--') && arg.includes('=')) {
			inline = arg.slice(arg.indexOf('=') + 1);
			arg = arg.slice(0, arg.indexOf('='));
		}
		const value = () => {
			if (inline !== undefined) return inline;
			const next = argv[++i];
			if (next === undefined) throw new UsageError(`${arg} needs a value`);
			return next;
		};
		switch (arg) {
			case '--help':
			case '-h':
				options.help = true;
				break;
			case '--insecure':
				options.insecure = true;
				break;
			case '--expect-platform':
				options.expectPlatform = value();
				break;
			case '--max-pages':
				options.maxPages = positiveInt(value(), arg);
				break;
			case '--concurrency':
				options.concurrency = positiveInt(value(), arg);
				break;
			case '--timeout-ms':
				options.timeoutMs = positiveInt(value(), arg);
				break;
			case '--forbid': {
				const source = value();
				try {
					options.forbid.push(new RegExp(source));
				} catch {
					throw new UsageError(`--forbid is not a valid regex: ${source}`);
				}
				break;
			}
			case '--hidden':
				options.hidden.push(pathOnly(value(), arg));
				break;
			case '--search':
				options.search.push(value());
				break;
			case '--pdf':
				options.pdf = pathOnly(value(), arg);
				break;
			case '--old-link':
				options.oldLinks.push(pathOnly(value(), arg));
				break;
			case '--json':
				options.json = value();
				break;
			default:
				if (arg.startsWith('-')) throw new UsageError(`Unknown option ${arg}`);
				positional.push(arg);
		}
	}
	if (options.help) return options;
	if (positional.length > 1) throw new UsageError('Give exactly one base URL');
	if (positional[0]) options.baseUrl = positional[0];
	if (!options.baseUrl) throw new UsageError('Missing base URL');
	let base;
	try {
		base = new URL(options.baseUrl);
	} catch {
		throw new UsageError(`Not a URL: ${options.baseUrl}`);
	}
	if (base.protocol !== 'http:' && base.protocol !== 'https:') {
		throw new UsageError('Base URL must start with http:// or https://');
	}
	options.baseUrl = base.origin;
	if (!['cloudflare', 'any'].includes(options.expectPlatform)) {
		throw new UsageError('--expect-platform must be cloudflare or any');
	}
	if (!options.search.length) options.search.push('grant');
	return options;
}

function pathOnly(value, flag) {
	if (!value.startsWith('/')) throw new UsageError(`${flag} must be a path starting with /`);
	return value;
}

function decodeXml(value) {
	return value
		.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
		.replaceAll('&lt;', '<')
		.replaceAll('&gt;', '>')
		.replaceAll('&quot;', '"')
		.replaceAll('&apos;', "'")
		.replaceAll('&amp;', '&')
		.trim();
}

/**
 * Read a sitemap or sitemap index. With baseOrigin, URLs on any other origin are
 * moved onto it (before the DNS switch the sitemap names the real domain) and the
 * foreign origins are reported so the caller can WARN.
 */
export function sitemapUrls(xml, baseOrigin) {
	const locs = (tag) =>
		[...xml.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'gi'))]
			.map((m) => /<loc\b[^>]*>([\s\S]*?)<\/loc>/i.exec(m[1])?.[1])
			.filter(Boolean)
			.map(decodeXml);
	const foreignOrigins = new Set();
	const rewrite = (raw) => {
		let url;
		try {
			url = new URL(raw);
		} catch {
			return null;
		}
		if (!baseOrigin || url.origin === baseOrigin) return url.href;
		foreignOrigins.add(url.origin);
		return new URL(url.pathname + url.search, baseOrigin).href;
	};
	return {
		pages: locs('url').map(rewrite).filter(Boolean),
		sitemaps: locs('sitemap').map(rewrite).filter(Boolean),
		foreignOrigins: [...foreignOrigins]
	};
}

/** SvelteKit's data URL: trailing slash dropped, root becomes /__data.json, query kept. */
export function dataUrlFor(pageUrl) {
	const url = new URL(pageUrl);
	url.hash = '';
	url.pathname = `${url.pathname.replace(/\/+$/, '')}/__data.json`;
	return url.href;
}

/** Mask a value for printing: `private@person.test` -> `pr***@p***.test`. */
export function maskSample(value) {
	const s = String(value ?? '');
	const email = /^([^@\s]+)@([^@\s]+)$/.exec(s);
	if (email) {
		const labels = email[2].split('.');
		const tld = labels.length > 1 ? `.${labels.pop()}` : '';
		return `${email[1].slice(0, 2)}***@${labels[0].slice(0, 1)}***${tld}`;
	}
	if (s.length <= 3) return '***';
	return `${s.slice(0, 2)}***(${s.length} chars)`;
}

function fingerprint(value) {
	return createHash('sha256').update(String(value)).digest('hex').slice(0, 12);
}

/**
 * Privacy patterns. Each key pattern is a field that must never reach public page
 * data, whatever its value:
 * - contactEmail/contactName/contactPhone: event submitter contacts, staff follow-up
 *   only. The funding page shows the contact's email on purpose, so objects whose
 *   `coil` is `funding` are exempt from that one.
 * - the rest of INTERNAL_FIELDS_BY_KIND: ordinary names such as `address`, so they
 *   count only on objects of that `coil`.
 * - every name in INTERNAL_ITEM_FIELDS (src/lib/server/public-item.ts): moderation
 *   and submitter fields that toPublicItem strips. Keep this list in step with it.
 */
export const INTERNAL_ITEM_FIELDS = [
	'adminNotes',
	'rejectionReason',
	'rejectedAt',
	'reviewedById',
	'reviewedAt',
	'submittedById',
	'submitterName',
	'submitterEmail'
];
const CONTACT_FIELDS = ['contactEmail', 'contactName', 'contactPhone'];
export const INTERNAL_FIELDS_BY_KIND = {
	events: CONTACT_FIELDS,
	funding: ['contactName', 'contactPhone'],
	jobs: ['department', 'address', 'zip'],
	redpages: ['tribalAffiliations', 'ownershipIdentity'],
	toolbox: ['categories']
};
// Organization verification bookkeeping (INTERNAL_ORGANIZATION_FIELDS).
const ORGANIZATION_FIELDS = ['verificationNotes', 'verifiedById'];

export function defaultPrivacyPatterns(forbid = []) {
	return [
		...CONTACT_FIELDS.map((key) => ({
			name: `key:${key}`,
			key,
			exemptCoils: key === 'contactEmail' ? ['funding'] : []
		})),
		...Object.entries(INTERNAL_FIELDS_BY_KIND)
			.filter(([coil]) => coil !== 'events' && coil !== 'funding')
			.flatMap(([coil, keys]) =>
				keys.map((key) => ({ name: `key:${key}`, key, exemptCoils: [], onlyCoil: coil }))
			),
		...[...INTERNAL_ITEM_FIELDS, ...ORGANIZATION_FIELDS].map((key) => ({
			name: `key:${key}`,
			key,
			exemptCoils: []
		})),
		// Rehearsal markers and other values that must not be on the site at all.
		...forbid.map((regex) => ({ name: `forbid:${regex.source}`, regex }))
	];
}

// Email-looking strings, reported for a human to eyeball; image names like logo@2x.png are not emails.
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.([A-Za-z]{2,})\b/g;
const NOT_EMAIL_TLD = /^(png|jpe?g|webp|gif|svg|avif|js|css|mjs|map)$/i;

function isEmpty(value) {
	return (
		value === null ||
		value === undefined ||
		value === '' ||
		value === false ||
		(Array.isArray(value) && value.length === 0)
	);
}

function skipsCoil(pattern, coil) {
	return pattern.exemptCoils.includes(coil) || (pattern.onlyCoil && pattern.onlyCoil !== coil);
}

/** Walk SvelteKit's devalue-flattened __data.json nodes (also streamed chunk lines). */
function scanDevalue(body, keyPatterns) {
	const pools = [];
	for (const line of body.split('\n')) {
		if (!line.trim()) continue;
		const parsed = JSON.parse(line);
		if (Array.isArray(parsed.nodes)) {
			for (const node of parsed.nodes) if (Array.isArray(node?.data)) pools.push(node.data);
		} else if (Array.isArray(parsed.data)) pools.push(parsed.data);
	}
	const found = [];
	for (const pool of pools) {
		const resolve = (ref) => {
			if (typeof ref !== 'number' || ref < 0) return undefined;
			const value = pool[ref];
			// ["Date", "..."] and similar typed values.
			return Array.isArray(value) && typeof value[0] === 'string' ? value[1] : value;
		};
		for (const node of pool) {
			if (!node || typeof node !== 'object' || Array.isArray(node)) continue;
			for (const pattern of keyPatterns) {
				if (!(pattern.key in node)) continue;
				const value = resolve(node[pattern.key]);
				if (isEmpty(value)) continue;
				if (skipsCoil(pattern, resolve(node.coil))) continue;
				found.push({ pattern: pattern.name, value });
			}
		}
	}
	return found;
}

/** Top-level text of the object literal that encloses `index`, nested objects removed. */
function enclosingObject(text, index) {
	const from = Math.max(0, text.lastIndexOf('<script', index));
	const stack = [];
	let inString = false;
	for (let i = from; i < index; i++) {
		const c = text[i];
		if (inString) {
			if (c === '\\') i++;
			else if (c === '"') inString = false;
		} else if (c === '"') inString = true;
		else if (c === '{') stack.push(i);
		else if (c === '}') stack.pop();
	}
	const start = stack.pop();
	if (start === undefined) return '';
	let out = '';
	let depth = 0;
	inString = false;
	for (let i = start; i < text.length; i++) {
		const c = text[i];
		if (inString) {
			if (depth === 1) out += c;
			if (c === '\\') {
				if (depth === 1) out += text[i + 1] ?? '';
				i++;
			} else if (c === '"') inString = false;
			continue;
		}
		if (c === '"') inString = true;
		else if (c === '{') depth++;
		else if (c === '}' && --depth === 0) break;
		if (depth === 1) out += c;
	}
	return out;
}

/** Text scan for HTML (SvelteKit embeds page data as a JS object literal) or unparsable data. */
function scanText(body, keyPatterns) {
	const found = [];
	for (const pattern of keyPatterns) {
		const re = new RegExp(
			`(?:"${pattern.key}"|\\b${pattern.key})\\s*:\\s*("(?:[^"\\\\]|\\\\.)*"|[^,}\\]]+)`,
			'g'
		);
		for (const match of body.matchAll(re)) {
			const raw = match[1].trim();
			if (/^(null|void 0|undefined|""|false|-1|\[)$/.test(raw)) continue;
			const value = raw.startsWith('"') ? raw.slice(1, -1) : raw;
			if (pattern.exemptCoils.length || pattern.onlyCoil) {
				const coil = /(?:"coil"|\bcoil)\s*:\s*"([^"]*)"/.exec(
					enclosingObject(body, match.index)
				)?.[1];
				if (skipsCoil(pattern, coil)) continue;
			}
			found.push({ pattern: pattern.name, value });
		}
	}
	return found;
}

/**
 * Scan one HTML or __data.json body. Returns hits with masked samples only;
 * `severity` is fail for privacy patterns and warn for email-looking strings.
 * `fingerprint` lets callers count distinct values without keeping them readable.
 */
export function scanPrivacy(body, url, patterns) {
	const keyPatterns = patterns.filter((p) => p.key);
	let keyHits;
	const isData = new URL(url).pathname.endsWith('/__data.json');
	try {
		keyHits = isData ? scanDevalue(body, keyPatterns) : scanText(body, keyPatterns);
	} catch {
		keyHits = scanText(body, keyPatterns);
	}
	const hits = keyHits.map(({ pattern, value }) => ({
		url,
		pattern,
		sample: maskSample(value),
		severity: 'fail',
		fingerprint: fingerprint(value)
	}));
	for (const pattern of patterns.filter((p) => p.regex)) {
		const re = new RegExp(pattern.regex.source, pattern.regex.flags.replace('g', '') + 'g');
		for (const match of body.matchAll(re)) {
			hits.push({
				url,
				pattern: pattern.name,
				sample: maskSample(match[0]),
				severity: 'fail',
				fingerprint: fingerprint(match[0])
			});
			if (!match[0]) break;
		}
	}
	for (const match of body.matchAll(EMAIL)) {
		if (NOT_EMAIL_TLD.test(match[1])) continue;
		const value = match[0].toLowerCase();
		hits.push({
			url,
			pattern: 'email-address',
			sample: maskSample(value),
			severity: 'warn',
			fingerprint: fingerprint(value)
		});
	}
	return hits;
}

/** Counts and exit code: 0 with no FAIL, 1 with any FAIL. */
export function summarize(results) {
	const count = (status) => results.filter((r) => r.status === status).length;
	const failed = count('FAIL');
	return {
		passed: count('PASS'),
		failed,
		warnings: count('WARN'),
		skipped: count('SKIP'),
		exitCode: failed ? 1 : 0
	};
}

export function percentile(values, p) {
	if (!values.length) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

function attrValues(html, tag, attr) {
	const re = new RegExp(`<${tag}\\b[^>]*?\\s${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'gi');
	return [...html.matchAll(re)].map((m) => (m[1] ?? m[2]).replaceAll('&amp;', '&'));
}

/** Same-origin links in HTML, hash removed. */
export function sameOriginLinks(html, pageUrl, tag = 'a', attr = 'href') {
	const origin = new URL(pageUrl).origin;
	const out = [];
	for (const raw of attrValues(html, tag, attr)) {
		try {
			const url = new URL(raw, pageUrl);
			url.hash = '';
			if (url.origin === origin) out.push(url.href);
		} catch {
			// Not a URL.
		}
	}
	return out;
}

/** Absolute URLs on another host that look like old object storage (un-rewritten legacy links). */
export function legacyStorageUrls(body, baseOrigin) {
	const host = new URL(baseOrigin).host;
	const out = new Set();
	for (const match of body.matchAll(/https?:\/\/[^\s"'<>\\)]+/g)) {
		let url;
		try {
			url = new URL(match[0]);
		} catch {
			continue;
		}
		if (url.host === host) continue;
		if (/minio|railway|r2\.cloudflarestorage|\/kb-uploads\//i.test(url.href)) out.add(url.href);
	}
	return [...out];
}

/**
 * Hosts a page names for itself (canonical, og:url) or for site files (/uploads/) that are not
 * the host under test. A wrong ORIGIN or PUBLIC_ASSET_BASE_URL passes the health check, breaks
 * the sign-in API, and stores new uploads under the wrong host for good.
 */
export function wrongHostUrls(body, baseOrigin) {
	const host = new URL(baseOrigin).host;
	const out = new Set();
	const named = [
		...body.matchAll(/<link[^>]+rel="canonical"[^>]*>|<meta[^>]+property="og:url"[^>]*>/g)
	].map((tag) => /(?:href|content)="([^"]+)"/.exec(tag[0])?.[1]);
	const files = [...body.matchAll(/https?:\/\/[^\s"'<>\\)]+\/uploads\/[^\s"'<>\\)]*/g)].map(
		(match) => match[0]
	);
	for (const value of [...named, ...files]) {
		try {
			if (value && new URL(value).host !== host) out.add(value);
		} catch {
			// not a URL
		}
	}
	return [...out];
}

// Real admin routes (src/routes/admin) used to probe the guard with encoded paths.
export const ADMIN_PROBE_PATHS = [
	'/admin',
	'/admin/events',
	'/admin/sources/health',
	'/admin/settings/branding'
];

/**
 * Spellings of an /admin path that a router may treat as /admin while a prefix check
 * on the raw path does not. Paths are sent raw, never through URL normalisation.
 */
export function adminPathVariants(path) {
	if (!path.startsWith('/admin')) throw new Error(`not an admin path: ${path}`);
	const rest = path.slice('/admin'.length);
	const variants = [
		{ name: '%61dmin', path: `/%61dmin${rest}` },
		{ name: '%41dmin', path: `/%41dmin${rest}` },
		{ name: 'ADMIN', path: `/ADMIN${rest}` },
		{ name: 'double slash', path: `//admin${rest}` },
		{ name: 'dot segment', path: `/./admin${rest}` }
	];
	// An encoded slash only means something when there is a segment after /admin.
	if (rest.startsWith('/')) {
		variants.splice(3, 0, { name: '%2F', path: `/admin%2F${rest.slice(1)}` });
	}
	return variants;
}

/**
 * Whether a signed-out response to an admin path kept the visitor out: a redirect to
 * the login page, 400, 401, 403 or 404, or (for __data.json) SvelteKit's 200 JSON that
 * only carries a redirect to login or an error. Anything else is `open`.
 */
export function guardOutcome(status, location, body, isData) {
	const toLogin = (value) => /\/auth\/login\b/.test(value || '');
	if (status >= 300 && status < 400) return toLogin(location) ? 'blocked' : 'open';
	if ([400, 401, 403, 404].includes(status)) return 'blocked';
	if (status === 200 && isData) {
		try {
			const json = JSON.parse(String(body).split('\n')[0]);
			if (json.type === 'redirect' && toLogin(json.location)) return 'blocked';
			if (json.type === 'error' && [401, 403, 404].includes(json.status)) return 'blocked';
		} catch {
			// Not SvelteKit data: treat as open.
		}
	}
	return 'open';
}

/**
 * Who answered a signed-out GET for a spelling of `plainPath`. The site's guard runs before
 * any route and sends the visitor to login with the path they asked for; a route that was
 * never matched answers 400 or 404. `later` means the request got past the guard and was
 * only stopped by the page or endpoint itself: form actions on that path have no such check.
 */
export function guardVerdict(plainPath, status, location, body, isData) {
	if (guardOutcome(status, location, body, isData) === 'open') {
		const target = fullyDecoded(String(location || '').split(/[?#]/)[0]);
		return status >= 300 && status < 400 && target === plainPath ? 'guard' : 'open';
	}
	if (status === 400 || status === 404) return 'guard';
	let loginUrl = location;
	if (status === 200 && isData) {
		try {
			loginUrl = JSON.parse(String(body).split('\n')[0]).location;
		} catch {
			loginUrl = '';
		}
	}
	const asked = /[?&]redirect=([^&#]*)/.exec(loginUrl || '');
	const wanted = plainPath.replace(/\/__data\.json$/, '');
	return asked && fullyDecoded(asked[1]).replace(/\/__data\.json$/, '') === wanted
		? 'guard'
		: 'later';
}

function fullyDecoded(value) {
	let current = value;
	for (let i = 0; i < 3; i++) {
		try {
			const next = decodeURIComponent(current);
			if (next === current) break;
			current = next;
		} catch {
			break;
		}
	}
	return current.replace(/\/\.(?=\/)/g, '');
}

function shouldCrawl(url, hidden) {
	const { pathname, search } = new URL(url);
	if (search.startsWith('?/')) return false; // form action
	if (FILE_EXTENSION.test(pathname)) return false;
	if (hidden.includes(pathname)) return false;
	return !CRAWL_SKIP_PREFIXES.some(
		(p) => pathname === p.replace(/\/$/, '') || pathname.startsWith(p)
	);
}

async function mapLimit(items, limit, fn) {
	const out = new Array(items.length);
	let next = 0;
	await Promise.all(
		Array.from({ length: Math.min(limit, items.length) }, async () => {
			while (next < items.length) {
				const i = next++;
				out[i] = await fn(items[i], i);
			}
		})
	);
	return out;
}

const ms = (start) => Math.round(performance.now() - start);

async function main(argv = process.argv.slice(2)) {
	let options;
	try {
		options = parseArgs(argv, process.env);
	} catch (err) {
		if (!(err instanceof UsageError)) throw err;
		console.error(`launch-check: ${err.message}\n\n${USAGE}`);
		return 2;
	}
	if (options.help) {
		console.log(USAGE);
		return 0;
	}
	if (options.insecure) {
		// Node's fetch exposes no per-request TLS option without the undici package, so this
		// process alone skips certificate checks. Never use it against staging or production.
		process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
		console.warn('WARNING: --insecure: TLS certificates are not checked in this run.');
	}

	const startedAt = performance.now();
	const base = options.baseUrl;
	const results = [];
	const report = (name, status, detail, duration = 0) => {
		results.push({ name, status, detail, durationMs: duration });
		console.log(`${status.padEnd(5)} ${name}  ${detail}  ${duration}ms`);
	};
	const abs = (path) => new URL(path, base).href;
	const sameOrigin = (url) => new URL(url).origin === base;

	/** One request; redirects are never followed here. Bodies are read only when asked. */
	async function request(url, { method = 'GET', headers = {}, read = true } = {}) {
		const start = performance.now();
		try {
			const res = await fetch(url, {
				method,
				headers: { 'user-agent': 'kb-launch-check', ...headers },
				redirect: 'manual',
				signal: AbortSignal.timeout(options.timeoutMs)
			});
			const ttfb = ms(start);
			let body = '';
			let bytes = 0;
			if (read && method !== 'HEAD') {
				const buf = Buffer.from(await res.arrayBuffer());
				bytes = buf.length;
				body = buf.toString('utf8');
			} else await res.body?.cancel();
			return { url, status: res.status, headers: res.headers, body, bytes, ttfb, total: ms(start) };
		} catch (err) {
			const reason = err?.cause?.code || err?.name || 'error';
			return {
				url,
				status: 0,
				headers: new Headers(),
				body: '',
				bytes: 0,
				ttfb: 0,
				total: ms(start),
				error: reason
			};
		}
	}

	/** Follow same-origin redirects (max 5); returns the final response and the hops. */
	async function follow(url, init) {
		const hops = [];
		let res = await request(url, init);
		while (
			res.status >= 300 &&
			res.status < 400 &&
			res.headers.get('location') &&
			hops.length < 5
		) {
			const next = new URL(res.headers.get('location'), res.url).href;
			hops.push({ status: res.status, to: next });
			if (!sameOrigin(next)) break;
			res = await request(next, init);
		}
		return { res, hops };
	}

	const statusText = (res) => (res.status ? String(res.status) : `no response (${res.error})`);
	const isHtml = (res) => (res.headers.get('content-type') || '').includes('text/html');
	const isLoginRedirect = (res) =>
		res.status >= 300 &&
		res.status < 400 &&
		/\/auth\/login\b/.test(res.headers.get('location') || '');

	// Everything fetched for privacy, headers, files and timing.
	const pages = new Map(); // url -> { html, data, fromSitemap }
	const privacyHits = [];
	const serverErrors = [];
	const sitemap404 = [];
	const other404 = [];
	const htmlTimings = [];
	const headerProblems = {
		poweredBy: new Set(),
		noCsp: new Set(),
		railway: new Set(),
		noCfRay: new Set()
	};
	const patterns = defaultPrivacyPatterns(options.forbid);

	function inspect(res, kind) {
		if (res.headers.get('x-powered-by')) headerProblems.poweredBy.add(res.url);
		for (const [name, value] of res.headers) {
			if (name.startsWith('x-railway') || (name === 'server' && /railway/i.test(value))) {
				headerProblems.railway.add(res.url);
			}
		}
		if (kind === 'html' && res.status === 200) {
			if (!res.headers.get('content-security-policy')) headerProblems.noCsp.add(res.url);
			if (!res.headers.get('cf-ray')) headerProblems.noCfRay.add(res.url);
		}
		if (res.status >= 500 || res.status === 0)
			serverErrors.push(`${new URL(res.url).pathname} ${statusText(res)}`);
		if (res.status === 200 && res.body)
			privacyHits.push(...scanPrivacy(res.body, res.url, patterns));
	}

	async function fetchPage(url, fromSitemap) {
		if (pages.has(url)) return pages.get(url);
		const entry = { url, fromSitemap, html: null, data: null };
		pages.set(url, entry);
		const { res } = await follow(url);
		entry.html = res;
		inspect(res, 'html');
		if (res.status === 200 && isHtml(res)) htmlTimings.push({ ttfb: res.ttfb, total: res.total });
		if (res.status === 404) (fromSitemap ? sitemap404 : other404).push(new URL(url).pathname);
		if (res.status === 200 && isHtml(res)) {
			entry.data = await request(dataUrlFor(res.url));
			inspect(entry.data, 'data');
		}
		return entry;
	}

	// 1. Health
	{
		const res = await request(abs('/api/health'));
		let detail = statusText(res);
		let status = 'FAIL';
		if (res.status === 200) {
			try {
				const json = JSON.parse(res.body);
				const bad = [];
				for (const [name, value] of Object.entries(json.services ?? {})) {
					if (value && typeof value === 'object') {
						if (typeof value.ok === 'boolean' ? !value.ok : value.available === false)
							bad.push(name);
					}
				}
				if (json.status !== 'ok') bad.unshift(`status=${json.status}`);
				status = bad.length ? 'FAIL' : 'PASS';
				detail = bad.length
					? `not ok: ${bad.join(', ')}`
					: `ok: ${Object.keys(json.services ?? {}).join(', ') || 'status'}`;
			} catch {
				detail = '200 but not JSON';
			}
		}
		report('health /api/health', status, detail, res.total);
	}

	// 2. Main pages
	const mainPaths = [...MAIN_PAGES, `/search?q=${encodeURIComponent(options.search[0])}`];
	for (const path of mainPaths) {
		const entry = await fetchPage(abs(path), false);
		const res = entry.html;
		const ok = res.status === 200 && isHtml(res);
		report(
			`page ${path}`,
			ok ? 'PASS' : 'FAIL',
			ok
				? `200 text/html ttfb ${res.ttfb}ms`
				: `${statusText(res)} ${res.headers.get('content-type') || ''}`.trim(),
			res.total
		);
	}
	const robots = await request(abs('/robots.txt'));
	report(
		'page /robots.txt',
		robots.status === 200 && /sitemap:/i.test(robots.body) ? 'PASS' : 'FAIL',
		robots.status === 200
			? `200, ${/sitemap:/i.test(robots.body) ? 'names a sitemap' : 'no Sitemap line'}`
			: statusText(robots),
		robots.total
	);
	// Check the sitemap as it is now, not a kept copy.
	const sitemapRes = await request(abs('/sitemap.xml'), {
		headers: { 'cache-control': 'no-cache' }
	});
	inspect(sitemapRes, 'xml');
	report(
		'page /sitemap.xml',
		sitemapRes.status === 200 && /<urlset|<sitemapindex/i.test(sitemapRes.body) ? 'PASS' : 'FAIL',
		`${statusText(sitemapRes)} ${sitemapRes.headers.get('content-type') || ''}`.trim(),
		sitemapRes.total
	);

	// 3. Crawl: sitemap (following indexes) first, then links found on the main pages.
	const crawlStart = performance.now();
	const sitemapPages = [];
	const foreign = new Set();
	{
		const queue = [sitemapRes];
		const seenMaps = new Set([abs('/sitemap.xml')]);
		while (queue.length) {
			const res = queue.shift();
			if (res.status !== 200) continue;
			const parsed = sitemapUrls(res.body, base);
			parsed.foreignOrigins.forEach((o) => foreign.add(o));
			sitemapPages.push(...parsed.pages);
			for (const child of parsed.sitemaps) {
				if (seenMaps.has(child) || seenMaps.size > 50) continue;
				seenMaps.add(child);
				queue.push(await request(child));
			}
		}
	}
	if (foreign.size) {
		report(
			'sitemap origin',
			'WARN',
			`sitemap names ${[...foreign].join(', ')}; crawled on ${base} instead`
		);
	} else if (sitemapPages.length) report('sitemap origin', 'PASS', `all URLs on ${base}`);
	const discovered = [...pages.values()].flatMap((p) =>
		p.html?.status === 200 ? sameOriginLinks(p.html.body, p.html.url) : []
	);
	const sitemapSet = new Set(sitemapPages);
	const crawlList = [...new Set([...sitemapPages, ...discovered])]
		.filter((u) => shouldCrawl(u, options.hidden) && !pages.has(u))
		.slice(0, Math.max(0, options.maxPages - pages.size));
	await mapLimit(crawlList, options.concurrency, (url) => fetchPage(url, sitemapSet.has(url)));
	const skippedByCap = Math.max(0, new Set([...sitemapPages, ...discovered]).size - pages.size);
	report(
		'crawl pages',
		serverErrors.length ? 'FAIL' : 'PASS',
		`${pages.size} pages + data (${sitemapPages.length} in sitemap${skippedByCap ? `, ${skippedByCap} not crawled: cap or skipped paths` : ''}); ${serverErrors.length ? `errors: ${serverErrors.slice(0, 10).join('; ')}` : 'no 5xx'}`,
		ms(crawlStart)
	);
	report(
		'crawl sitemap 404s',
		sitemap404.length ? 'FAIL' : 'PASS',
		sitemap404.length ? `${sitemap404.length}: ${sitemap404.slice(0, 10).join(', ')}` : 'none'
	);
	if (other404.length)
		report('crawl link 404s', 'WARN', `${other404.length}: ${other404.slice(0, 10).join(', ')}`);

	// 4. Privacy
	{
		const fails = privacyHits.filter((h) => h.severity === 'fail');
		const builtIn = fails.filter((h) => h.pattern.startsWith('key:'));
		const forbidden = fails.filter((h) => h.pattern.startsWith('forbid:'));
		const show = (hits) =>
			hits
				.slice(0, 10)
				.map((h) => `${new URL(h.url).pathname} ${h.pattern} ${h.sample}`)
				.join('; ');
		report(
			'privacy internal fields',
			builtIn.length ? 'FAIL' : 'PASS',
			builtIn.length
				? `${builtIn.length} hits: ${show(builtIn)}`
				: `none in ${pages.size} pages and their data`
		);
		if (options.forbid.length) {
			report(
				'privacy --forbid patterns',
				forbidden.length ? 'FAIL' : 'PASS',
				forbidden.length ? `${forbidden.length} hits: ${show(forbidden)}` : 'none'
			);
		}
		const bySection = new Map();
		for (const hit of privacyHits.filter((h) => h.severity === 'warn')) {
			const section =
				new URL(hit.url).pathname.replace(/\/__data\.json$/, '').split('/')[1] || 'home';
			if (!bySection.has(section)) bySection.set(section, new Map());
			bySection.get(section).set(hit.fingerprint, hit.sample);
		}
		if (!bySection.size) report('privacy email addresses', 'PASS', 'no email-looking strings');
		for (const [section, emails] of bySection) {
			report(
				`privacy email addresses /${section === 'home' ? '' : section}`,
				'WARN',
				`${emails.size} distinct, eyeball them: ${[...emails.values()].slice(0, 5).join(', ')}`
			);
		}
	}

	// 5. Search
	const hiddenSlugs = options.hidden
		.map((p) => p.replace(/\/+$/, '').split('/').pop())
		.filter(Boolean);
	const searchBodies = [];
	async function search(term) {
		const res = await request(abs(`/api/search?q=${encodeURIComponent(term)}`));
		let json = null;
		try {
			json = JSON.parse(res.body);
		} catch {
			// Reported by the caller.
		}
		const results = Array.isArray(json?.results) ? json.results : [];
		if (json) searchBodies.push({ term, results });
		return { res, json, results };
	}
	for (const term of options.search) {
		const { res, json, results } = await search(term);
		const ok = res.status === 200 && json && results.length > 0;
		report(
			`search "${term}"`,
			ok ? 'PASS' : 'FAIL',
			res.status !== 200
				? statusText(res)
				: !json
					? '200 but not JSON'
					: `${results.length} results`,
			res.total
		);
	}
	{
		const { res, json, results } = await search(NONSENSE_TERM);
		const ok = res.status === 200 && json && results.length === 0;
		report(
			'search nonsense term',
			ok ? 'PASS' : 'FAIL',
			res.status === 200 ? `${results.length} results` : statusText(res),
			res.total
		);
	}
	for (const slug of hiddenSlugs) await search(slug.replace(/[-_]+/g, ' '));
	if (hiddenSlugs.length) {
		const leaks = [];
		for (const { term, results } of searchBodies) {
			for (const result of results) {
				const text = JSON.stringify([result.href, result.slug, result.id]);
				for (const slug of hiddenSlugs) if (text.includes(slug)) leaks.push(`"${term}" -> ${slug}`);
			}
		}
		report(
			'search hides --hidden items',
			leaks.length ? 'FAIL' : 'PASS',
			leaks.length ? leaks.slice(0, 10).join('; ') : `${hiddenSlugs.length} slugs absent`
		);
	}
	{
		const times = [];
		let errors = 0;
		for (let i = 0; i < 10; i++) {
			const res = await request(abs(`/api/search?q=${encodeURIComponent(options.search[0])}`));
			if (res.status !== 200) errors++;
			times.push(res.total);
		}
		report(
			'search latency x10',
			errors ? 'FAIL' : 'PASS',
			`median ${percentile(times, 50)}ms p95 ${percentile(times, 95)}ms${errors ? `, ${errors} non-200` : ''}`,
			times.reduce((a, b) => a + b, 0)
		);
	}

	// 6. Hidden items
	for (const path of options.hidden) {
		const html = await request(abs(path));
		const data = await request(dataUrlFor(abs(path)));
		let dataHidden = data.status === 404 || isLoginRedirect(data);
		if (data.status === 200) {
			try {
				const json = JSON.parse(data.body.split('\n')[0]);
				dataHidden =
					(json.type === 'redirect' && /\/auth\/login\b/.test(json.location || '')) ||
					(json.type === 'error' && [401, 403, 404].includes(json.status)) ||
					(json.nodes ?? []).some((n) => n?.type === 'error' && [401, 403, 404].includes(n.status));
			} catch {
				dataHidden = false;
			}
		}
		const htmlHidden = html.status === 404 || isLoginRedirect(html);
		const slug = path.replace(/\/+$/, '').split('/').pop();
		const inSitemap = sitemapPages.some((u) =>
			new URL(u).pathname.replace(/\/+$/, '').endsWith(`/${slug}`)
		);
		const ok = htmlHidden && dataHidden && !inSitemap;
		report(
			`hidden ${path}`,
			ok ? 'PASS' : 'FAIL',
			`page ${statusText(html)}, data ${statusText(data)}${dataHidden ? ' (hidden)' : ' (VISIBLE)'}, ${inSitemap ? 'IN SITEMAP' : 'not in sitemap'}`,
			html.total + data.total
		);
	}

	// 7. Files
	const bodies = [...pages.values()].flatMap((p) =>
		[p.html, p.data].filter((r) => r?.status === 200)
	);
	{
		let pdfPath = options.pdf;
		if (!pdfPath) {
			for (const res of bodies) {
				const match =
					/(?:https?:\/\/[^"'\s<>\\]+)?\/(?:uploads|resources)\/[^"'\s<>\\?#]+\.pdf/i.exec(
						res.body
					);
				if (!match) continue;
				const url = new URL(match[0], base);
				if (url.origin === base) {
					pdfPath = url.pathname;
					break;
				}
			}
		}
		if (!pdfPath)
			report(
				'file PDF ranges',
				'SKIP',
				'no --pdf given and no /uploads/ or /resources/ PDF link found'
			);
		else {
			const start = performance.now();
			const { res: head, hops } = await follow(abs(pdfPath), { method: 'HEAD' });
			const pdfUrl = head.url;
			const problems = [];
			if (head.status !== 200) problems.push(`HEAD ${statusText(head)}`);
			if (head.headers.get('accept-ranges') !== 'bytes') problems.push('no accept-ranges: bytes');
			const ranged = await request(pdfUrl, { headers: { range: 'bytes=0-1023' } });
			const contentRange = ranged.headers.get('content-range') || '';
			const size = Number(
				/\/(\d+)$/.exec(contentRange)?.[1] || head.headers.get('content-length') || 0
			);
			if (ranged.status !== 206) problems.push(`range ${statusText(ranged)} not 206`);
			else if (!contentRange.startsWith('bytes 0-')) problems.push('206 without content-range');
			if (ranged.status === 206 && ranged.bytes !== Math.min(1024, size))
				problems.push(`range gave ${ranged.bytes} bytes`);
			const etag = head.headers.get('etag') || ranged.headers.get('etag');
			if (!etag) problems.push('no etag');
			else {
				const conditional = await request(pdfUrl, {
					headers: { 'if-none-match': etag },
					read: false
				});
				if (conditional.status !== 304)
					problems.push(`if-none-match ${statusText(conditional)} not 304`);
			}
			if (size) {
				const beyond = await request(pdfUrl, {
					headers: { range: `bytes=${size + 100}-${size + 200}` },
					read: false
				});
				if (beyond.status !== 416) problems.push(`out-of-range ${statusText(beyond)} not 416`);
			} else problems.push('size unknown, 416 not tested');
			report(
				`file PDF ${pdfPath}`,
				problems.length ? 'FAIL' : 'PASS',
				`${hops.length ? `via ${new URL(pdfUrl).pathname}, ` : ''}${problems.length ? problems.join('; ') : `200, 206 (${ranged.bytes} B of ${size}), 304, 416`}`,
				ms(start)
			);
		}
	}
	{
		const images = [
			...new Set(
				[...pages.values()]
					.filter((p) => p.html?.status === 200)
					.flatMap((p) => sameOriginLinks(p.html.body, p.html.url, 'img', 'src'))
					.filter((u) => new URL(u).pathname.startsWith('/uploads/'))
			)
		].slice(0, 200);
		const start = performance.now();
		const bad = (
			await mapLimit(images, options.concurrency, async (url) => {
				let res = await request(url, { method: 'HEAD' });
				if (res.status === 405 || res.status === 501) {
					res = await request(url, { headers: { range: 'bytes=0-0' }, read: false });
				}
				const type = res.headers.get('content-type') || '';
				const ok = (res.status === 200 || res.status === 206) && type.startsWith('image/');
				return ok ? null : `${new URL(url).pathname} ${statusText(res)} ${type}`.trim();
			})
		).filter(Boolean);
		if (!images.length)
			report('file images /uploads/', 'SKIP', 'no <img src> under /uploads/ on crawled pages');
		else {
			report(
				'file images /uploads/',
				bad.length ? 'FAIL' : 'PASS',
				bad.length
					? `${bad.length}/${images.length} bad: ${bad.slice(0, 10).join('; ')}`
					: `${images.length} images load as image/*`,
				ms(start)
			);
		}
	}
	{
		const legacy = new Map();
		for (const res of bodies) {
			for (const url of legacyStorageUrls(res.body, base)) {
				if (!legacy.has(url)) legacy.set(url, new URL(res.url).pathname);
			}
		}
		report(
			'file legacy storage links',
			legacy.size ? 'FAIL' : 'PASS',
			legacy.size
				? `${legacy.size}: ${[...legacy]
						.slice(0, 10)
						.map(([u, on]) => `${new URL(u).host}${new URL(u).pathname} on ${on}`)
						.join('; ')}`
				: 'no MinIO/Railway/R2-endpoint/kb-uploads URLs on other hosts'
		);
	}

	{
		const wrong = new Map();
		for (const res of bodies) {
			for (const url of wrongHostUrls(res.body, base)) {
				if (!wrong.has(url)) wrong.set(url, new URL(res.url).pathname);
			}
		}
		report(
			'site host in canonical and file links',
			wrong.size ? 'FAIL' : 'PASS',
			wrong.size
				? `${wrong.size} name another host (check ORIGIN and PUBLIC_ASSET_BASE_URL): ${[...wrong]
						.slice(0, 5)
						.map(([u, on]) => `${new URL(u).host}${new URL(u).pathname} on ${on}`)
						.join('; ')}`
				: `canonical, og:url and /uploads/ links all use ${new URL(base).host}`
		);
	}

	// 8. Old links
	for (const path of options.oldLinks) {
		const { res, hops } = await follow(abs(path), { read: false });
		const first = hops[0];
		const ok =
			first &&
			hops.every((h) => sameOrigin(h.to)) &&
			new URL(res.url).pathname.startsWith('/uploads/') &&
			res.status === 200;
		report(
			`old link ${path}`,
			ok ? 'PASS' : 'FAIL',
			first
				? `${first.status} -> ${new URL(res.url).pathname} ${statusText(res)}`
				: `no redirect (${statusText(res)})`,
			res.total
		);
	}
	{
		const { res, hops } = await follow(abs(MISSING_LEGACY_KEY), { read: false });
		const ok =
			hops.length > 0 && new URL(res.url).pathname.startsWith('/uploads/') && res.status === 404;
		report(
			'old link rule /kb-uploads/',
			ok ? 'PASS' : 'FAIL',
			hops.length
				? `${hops[0].status} -> ${new URL(res.url).pathname} ${statusText(res)}`
				: `no redirect (${statusText(res)})`,
			res.total
		);
	}

	// 9. Sign-in surface, anonymously
	{
		const login = await request(abs('/auth/login'));
		inspect(login, 'html');
		report(
			'auth /auth/login',
			login.status === 200 && isHtml(login) ? 'PASS' : 'FAIL',
			statusText(login),
			login.total
		);
		const admin = await request(abs('/admin'), { read: false });
		report(
			'auth /admin anonymous',
			isLoginRedirect(admin) ? 'PASS' : 'FAIL',
			admin.status >= 300 && admin.status < 400
				? `${admin.status} -> ${new URL(admin.headers.get('location') || '', base).pathname}`
				: statusText(admin),
			admin.total
		);
		const session = await request(abs('/api/auth/get-session'));
		const anonymous =
			['', 'null', '{}'].includes(session.body.trim()) ||
			/^\{"session":null/.test(session.body.trim());
		report(
			'auth get-session anonymous',
			session.status === 200 && anonymous ? 'PASS' : 'FAIL',
			session.status === 200
				? anonymous
					? '200 null session'
					: '200 but a session came back'
				: statusText(session),
			session.total
		);
	}

	// 9b. Admin guard with encoded paths. fetch/URL would normalise `//admin` and `/./admin`,
	// so these go through node:http(s) with the raw path. Signed out, GET only.
	{
		const baseUrl = new URL(base);
		const client = baseUrl.protocol === 'https:' ? https : http;
		const rawGet = (path) =>
			new Promise((resolve) => {
				const start = performance.now();
				const req = client.request(
					{
						hostname: baseUrl.hostname,
						port: baseUrl.port || undefined,
						path,
						method: 'GET',
						headers: { 'user-agent': 'kb-launch-check' },
						rejectUnauthorized: !options.insecure,
						timeout: options.timeoutMs
					},
					(res) => {
						const chunks = [];
						let size = 0;
						res.on('data', (chunk) => {
							if (size < 65536) chunks.push(chunk);
							size += chunk.length;
						});
						res.on('end', () =>
							resolve({
								status: res.statusCode,
								location: res.headers.location || '',
								body: Buffer.concat(chunks).toString('utf8'),
								total: ms(start)
							})
						);
					}
				);
				req.on('timeout', () => req.destroy(new Error('timeout')));
				req.on('error', (err) =>
					resolve({
						status: 0,
						location: '',
						body: '',
						total: ms(start),
						error: err.code || err.message
					})
				);
				req.end();
			});
		const describe = (r) =>
			r.status >= 300 && r.status < 400
				? `${r.status} -> ${r.location.split('?')[0]}`
				: r.status
					? String(r.status)
					: `no response (${r.error})`;
		const plain = await rawGet('/admin');
		report(
			'admin guard plain /admin',
			guardOutcome(plain.status, plain.location, plain.body, false) === 'blocked' ? 'PASS' : 'FAIL',
			describe(plain),
			plain.total
		);
		for (const adminPath of ADMIN_PROBE_PATHS) {
			const start = performance.now();
			const open = [];
			const past = [];
			for (const target of [adminPath, `${adminPath}/__data.json`]) {
				const isData = target.endsWith('/__data.json');
				for (const variant of adminPathVariants(target)) {
					const res = await rawGet(variant.path);
					const verdict = guardVerdict(target, res.status, res.location, res.body, isData);
					if (verdict === 'open') open.push(`${variant.path} ${describe(res)}`);
					if (verdict === 'later') past.push(`${variant.path} ${describe(res)}`);
				}
			}
			report(
				`admin guard encoded ${adminPath}`,
				open.length || past.length ? 'FAIL' : 'PASS',
				open.length
					? `${open.length} variants not blocked (plain /admin gives ${describe(plain)}): ${open.slice(0, 12).join('; ')}`
					: past.length
						? `${past.length} variants got past the guard and were only stopped by the page itself, so a form POST there would not be stopped: ${past.slice(0, 6).join('; ')}`
						: 'every encoded variant stopped by the guard (page and data)',
				ms(start)
			);
		}
	}

	// 10. Headers
	{
		const list = (set) =>
			[...set]
				.slice(0, 5)
				.map((u) => new URL(u).pathname)
				.join(', ');
		const { poweredBy, noCsp, railway, noCfRay } = headerProblems;
		report(
			'headers x-powered-by',
			poweredBy.size ? 'FAIL' : 'PASS',
			poweredBy.size ? `on ${poweredBy.size}: ${list(poweredBy)}` : 'absent'
		);
		report(
			'headers content-security-policy',
			noCsp.size ? 'FAIL' : 'PASS',
			noCsp.size ? `missing on ${noCsp.size}: ${list(noCsp)}` : 'on every HTML page'
		);
		if (options.expectPlatform === 'cloudflare') {
			report(
				'headers cf-ray',
				noCfRay.size ? 'FAIL' : 'PASS',
				noCfRay.size ? `missing on ${noCfRay.size}: ${list(noCfRay)}` : 'present'
			);
			report(
				'headers no Railway',
				railway.size ? 'FAIL' : 'PASS',
				railway.size ? `on ${railway.size}: ${list(railway)}` : 'absent'
			);
		} else if (railway.size)
			report('headers no Railway', 'WARN', `Railway headers on ${list(railway)}`);
		const home = pages.get(abs('/'))?.html;
		const robotsTag = home?.headers.get('x-robots-tag') || '';
		if (/noindex/i.test(robotsTag))
			report('headers x-robots-tag', 'INFO', `home page says "${robotsTag}" (staging)`);
	}

	// 11. Removed machine endpoints
	for (const path of ['/api/reindex', '/api/source-ops/run-due']) {
		const res = await request(abs(path), { read: false });
		report(
			`removed ${path}`,
			[404, 405].includes(res.status) ? 'PASS' : 'FAIL',
			statusText(res),
			res.total
		);
	}

	// Timing table
	if (htmlTimings.length) {
		const row = (label, values) =>
			`  ${label.padEnd(6)} min ${String(Math.min(...values)).padStart(5)}  median ${String(percentile(values, 50)).padStart(5)}  p95 ${String(percentile(values, 95)).padStart(5)}  max ${String(Math.max(...values)).padStart(5)}  ms`;
		console.log(`\nTiming over ${htmlTimings.length} HTML pages:`);
		console.log(
			row(
				'ttfb',
				htmlTimings.map((t) => t.ttfb)
			)
		);
		console.log(
			row(
				'total',
				htmlTimings.map((t) => t.total)
			)
		);
	}

	const summary = summarize(results);
	const seconds = ((performance.now() - startedAt) / 1000).toFixed(1);
	console.log(
		`\nlaunch-check: ${summary.passed} passed, ${summary.failed} failed, ${summary.warnings} warnings, ${summary.skipped} skipped in ${seconds}s`
	);
	if (options.json) {
		await writeFile(
			options.json,
			JSON.stringify(
				{ baseUrl: base, finishedAt: new Date().toISOString(), summary, results },
				null,
				'\t'
			) + '\n'
		);
	}
	return summary.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().then(
		(code) => {
			process.exitCode = code;
		},
		(err) => {
			console.error(`launch-check: crashed: ${err?.message ?? err}`);
			process.exitCode = 1;
		}
	);
}
