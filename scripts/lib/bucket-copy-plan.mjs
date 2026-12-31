// Pure decisions for scripts/copy-bucket-to-r2.mjs, kept free of S3 and env access so they
// can be unit tested.

/**
 * @typedef {object} ObjectInfo
 * @property {string} key
 * @property {number} size
 * @property {string | undefined} [etag] ETag as listed (quotes allowed) or the MD5 of a local file.
 * @property {Date | number | string | undefined} [lastModified]
 * @property {string} [filePath] Set for files from the local resources dir.
 */

/**
 * Strips quotes and lowercases an ETag; returns undefined when there is none.
 * @param {unknown} etag
 */
export function normalizeEtag(etag) {
	if (typeof etag !== 'string') return undefined;
	const normalized = etag.trim().replace(/^W\//, '').replace(/^"|"$/g, '').toLowerCase();
	return normalized || undefined;
}

/** A single-part upload's ETag is the hex MD5 of the content; multipart ones end in `-N`. */
/** @param {unknown} etag */
export function isPlainMd5Etag(etag) {
	const normalized = normalizeEtag(etag);
	return normalized !== undefined && /^[0-9a-f]{32}$/.test(normalized);
}

/**
 * Whether two plain MD5 ETags prove the destination holds the source's content. A multipart or
 * missing ETag proves nothing, whatever the size and dates: such a key is copied again, and the
 * final check compares a sha256 of both (see needsContentHash).
 *
 * @param {ObjectInfo} source
 * @param {ObjectInfo | undefined} destination
 */
export function isSameObject(source, destination) {
	if (!destination || source.size !== destination.size) return false;
	return (
		isPlainMd5Etag(source.etag) &&
		isPlainMd5Etag(destination.etag) &&
		normalizeEtag(source.etag) === normalizeEtag(destination.etag)
	);
}

/**
 * Same size, but an ETag on either side is multipart or missing, so only reading both bodies can
 * tell whether they match.
 *
 * @param {ObjectInfo} source
 * @param {ObjectInfo | undefined} destination
 */
export function needsContentHash(source, destination) {
	if (!destination || source.size !== destination.size) return false;
	return !isPlainMd5Etag(source.etag) || !isPlainMd5Etag(destination.etag);
}

/** Response headers the copy keeps; a copy that differs in any of them serves differently. */
export const SERVING_FIELDS = [
	'ContentType',
	'CacheControl',
	'ContentDisposition',
	'ContentEncoding'
];

/**
 * The serving headers that differ between what the source (or a local file) would serve and
 * what the destination serves. A header missing on both sides matches.
 *
 * @param {Partial<Record<string, unknown>>} expected
 * @param {Partial<Record<string, unknown>>} actual
 */
export function servingDifferences(expected, actual) {
	return SERVING_FIELDS.filter((field) => (expected[field] ?? '') !== (actual[field] ?? ''));
}

/**
 * Splits the inventory into objects to copy and objects already present.
 *
 * @param {ObjectInfo[]} inventory
 * @param {Map<string, ObjectInfo>} destinationObjects
 */
export function planCopy(inventory, destinationObjects) {
	/** @type {ObjectInfo[]} */
	const toCopy = [];
	/** @type {ObjectInfo[]} */
	const present = [];
	for (const item of inventory) {
		(isSameObject(item, destinationObjects.get(item.key)) ? present : toCopy).push(item);
	}
	return { toCopy, present };
}

/** @param {string} key */
function prefixOf(key) {
	const slash = key.indexOf('/');
	return slash === -1 ? '(root)' : key.slice(0, slash + 1);
}

/**
 * Compares every source object with the destination by the same rule as planCopy, and sums
 * counts and bytes per top-level prefix. Keys the ETags cannot decide are listed as
 * `unverified`: the caller compares their content before calling the copy complete.
 *
 * @param {ObjectInfo[]} inventory
 * @param {Map<string, ObjectInfo>} destinationObjects
 */
export function compareInventory(inventory, destinationObjects) {
	const totals = new Map();
	const missing = [];
	const different = [];
	const unverified = [];
	const sourcePrefixes = new Set();

	/** @param {string} prefix */
	const row = (prefix) => {
		let current = totals.get(prefix);
		if (!current) {
			current = {
				prefix,
				sourceObjects: 0,
				sourceBytes: 0,
				destinationObjects: 0,
				destinationBytes: 0,
				differing: 0
			};
			totals.set(prefix, current);
		}
		return current;
	};

	for (const item of inventory) {
		const prefix = prefixOf(item.key);
		sourcePrefixes.add(prefix);
		const current = row(prefix);
		current.sourceObjects += 1;
		current.sourceBytes += item.size;
		const copied = destinationObjects.get(item.key);
		if (!copied) {
			missing.push(item.key);
			current.differing += 1;
		} else if (needsContentHash(item, copied)) {
			unverified.push(item.key);
		} else if (!isSameObject(item, copied)) {
			different.push(item.key);
			current.differing += 1;
		}
	}

	const sourceKeys = new Set(inventory.map((item) => item.key));
	const otherPrefixes = new Set();
	const extra = [];
	for (const [key, object] of destinationObjects) {
		const prefix = prefixOf(key);
		if (!sourcePrefixes.has(prefix)) {
			otherPrefixes.add(prefix);
			continue;
		}
		// Keys under a source prefix that the source does not have are listed, not a mismatch.
		if (!sourceKeys.has(key)) {
			extra.push(key);
			continue;
		}
		const current = row(prefix);
		current.destinationObjects += 1;
		current.destinationBytes += object.size;
	}

	const rows = [...totals.values()]
		.sort((a, b) => a.prefix.localeCompare(b.prefix))
		.map(({ differing, ...rest }) => ({ ...rest, status: differing ? 'MISMATCH' : 'match' }));
	return {
		ok: missing.length === 0 && different.length === 0,
		rows,
		missing,
		different,
		unverified,
		extra: extra.sort(),
		otherPrefixes: [...otherPrefixes].sort()
	};
}

// A stored file's path: `/uploads/<key>`, `/kb-uploads/<key>` (old MinIO bucket-style URLs) or
// `/resources/<path>` (the old site's files, stored as `resources/<path>`).
const STORED_PATH = /^\/(kb-uploads|uploads|resources)\/(.+)$/;
// Links to stored files inside rich text or markdown.
const EMBEDDED_LINK =
	/(?:https?:)?(?:\/\/[^\s"'()<>[\]]+)?\/(?:kb-uploads|uploads|resources)\/[^\s"'()<>[\]]+/gi;

/**
 * A key as a link spells it: each segment as `encodeURIComponent` writes it. With the raw key,
 * the one spelling the read rule (scripts/lib/media-policy.mjs) accepts.
 *
 * @param {string} key
 */
export function encodeKey(key) {
	return key.split('/').map(encodeURIComponent).join('/');
}

/** @param {string} value */
function decodeKey(value) {
	try {
		const key = value
			.split('/')
			.map((segment) => decodeURIComponent(segment))
			.join('/');
		return key && !key.split('/').includes('..') ? key : null;
	} catch {
		return null;
	}
}

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

/** Local and private-network hosts: a dev or self-hosted storage server's own. */
/** @param {string} hostname */
export function isLocalNetworkHostname(hostname) {
	const normalized = hostname.trim().toLowerCase();
	if (!normalized) return false;
	if (LOCAL_HOSTNAMES.has(normalized) || normalized.endsWith('.local')) return true;
	if (/^10(?:\.\d{1,3}){3}$/.test(normalized)) return true;
	if (/^192\.168(?:\.\d{1,3}){2}$/.test(normalized)) return true;
	return /^172\.(1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2}$/.test(normalized);
}

/**
 * The hosts whose `/uploads/`, `/kb-uploads/` and `/resources/` paths are this site's files:
 * the given ones (host or host:port, any case) plus local hosts. A path on any other host is
 * someone else's file that happens to share the name.
 *
 * @param {Iterable<string>} hosts
 */
export function storageHostMatcher(hosts = []) {
	const named = new Set([...hosts].map((host) => host.trim().toLowerCase()).filter(Boolean));
	/** @param {URL} url */
	return (url) =>
		named.has(url.host.toLowerCase()) ||
		named.has(url.hostname.toLowerCase()) ||
		isLocalNetworkHostname(url.hostname);
}

/**
 * @typedef {object} StoredUrl
 * @property {string} key The bucket key.
 * @property {'uploads' | 'kb-uploads' | 'resources'} prefix The path's first folder.
 * @property {string} written The path after that folder, exactly as written in the value.
 * @property {string} suffix The query string and fragment as written, if any.
 * @property {boolean} relative Whether the value is a site path (`/uploads/…`) rather than a URL.
 */

/**
 * The one parser for stored file links, used by the bucket copy, the link rewrite and the file
 * route's visibility rule. Accepts a site path (`/uploads/<key>`, `/kb-uploads/<key>`,
 * `/resources/<path>`) or an absolute or protocol-relative http(s) URL with such a path on a
 * storage host. Anything else (other hosts, external pages, data URLs, plain text) -> null.
 *
 * @param {unknown} value
 * @param {(url: URL) => boolean} [isStorageHost] From storageHostMatcher; local hosts only by default.
 * @returns {StoredUrl | null}
 */
export function parseStoredUrl(value, isStorageHost = storageHostMatcher()) {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	if (!trimmed) return null;

	let rawPath;
	const relative = trimmed.startsWith('/') && !trimmed.startsWith('//');
	if (relative) {
		rawPath = trimmed;
	} else {
		try {
			const url = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed);
			if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
			if (!isStorageHost(url)) return null;
		} catch {
			return null;
		}
		// The path as written: the URL parser would re-encode it.
		const authority = /^(?:https?:)?\/\/[^/?#\\]*/i.exec(trimmed);
		if (!authority) return null;
		rawPath = trimmed.slice(authority[0].length);
	}
	const cut = rawPath.search(/[?#]/);
	const path = cut === -1 ? rawPath : rawPath.slice(0, cut);
	const match = STORED_PATH.exec(path);
	if (!match) return null;
	const decoded = decodeKey(match[2]);
	if (!decoded) return null;
	const prefix = /** @type {StoredUrl['prefix']} */ (match[1]);
	return {
		key: prefix === 'resources' ? `resources/${decoded}` : decoded,
		prefix,
		written: match[2],
		suffix: cut === -1 ? '' : rawPath.slice(cut),
		relative
	};
}

/**
 * Maps a stored file URL or site-relative path to its bucket key (see parseStoredUrl).
 *
 * @param {unknown} value
 * @param {(url: URL) => boolean} [isStorageHost]
 * @returns {string | null}
 */
export function objectKeyFromStoredUrl(value, isStorageHost = storageHostMatcher()) {
	return parseStoredUrl(value, isStorageHost)?.key ?? null;
}

// An HTML link attribute's whole value, quoted or bare: the URL a browser follows, parentheses
// and all.
const LINK_ATTRIBUTE = /\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+))/gi;
const HAS_STORED_PATH = /\/(?:kb-uploads|uploads|resources)\//i;
/** @type {Record<string, string>} */
const NAMED_REFERENCES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

/**
 * An attribute value as the browser reads it. An unknown named reference stays as written, so
 * the copy reports that file missing instead of guessing its name.
 *
 * @param {string} value
 */
function decodeAttributeValue(value) {
	return value.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (whole, dec, hex, name) => {
		if (name) return NAMED_REFERENCES[name.toLowerCase()] ?? whole;
		const code = dec ? Number(dec) : parseInt(hex, 16);
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
	});
}

/**
 * A link written back as a double-quoted attribute value.
 *
 * @param {string} link
 */
export function quotedAttribute(link) {
	return `"${link.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;
}

/**
 * The stored-file links inside rich text or markdown: what the copy reads and the link rewrite
 * changes, so both see the same links. An `href` or `src` attribute is read whole and decoded,
 * as the browser and the media policy read it; `index` and `length` then cover the attribute's
 * written value, quotes included (`attribute` is true). Elsewhere, site paths, protocol-relative
 * and absolute URLs are found in the text, each without trailing sentence punctuation.
 *
 * @param {string} text
 * @returns {{ link: string, index: number, length: number, attribute: boolean }[]}
 */
export function embeddedStoredLinks(text) {
	const found = [];
	/** @type {[number, number][]} */
	const attributes = [];
	for (const match of text.matchAll(LINK_ATTRIBUTE)) {
		const written = match[1] ?? match[2] ?? match[3];
		const length = match[3] === undefined ? written.length + 2 : written.length;
		const index = (match.index ?? 0) + match[0].length - length;
		attributes.push([index, index + length]);
		const link = decodeAttributeValue(written).trim();
		if (HAS_STORED_PATH.test(link)) found.push({ link, index, length, attribute: true });
	}
	for (const match of text.matchAll(EMBEDDED_LINK)) {
		const index = match.index ?? 0;
		if (attributes.some(([start, end]) => index >= start && index < end)) continue;
		const link = match[0].replace(/[.,;:!?]+$/, '');
		found.push({ link, index, length: link.length, attribute: false });
	}
	return found.sort((a, b) => a.index - b.index);
}

/**
 * Every bucket key referenced by a stored value: plain URL columns, JSON arrays and objects,
 * and links inside rich text.
 *
 * @param {unknown} value
 * @param {Set<string>} [keys]
 * @param {(url: URL) => boolean} [isStorageHost] From storageHostMatcher; local hosts only by default.
 */
export function collectStoredKeys(value, keys = new Set(), isStorageHost = storageHostMatcher()) {
	if (typeof value === 'string') {
		const whole = objectKeyFromStoredUrl(value, isStorageHost);
		if (whole) keys.add(whole);
		const embedded = embeddedStoredLinks(value);
		// A single link that is the whole value: the embedded form would only repeat it, cut
		// short at the first space in a file name, and be reported as a missing file.
		if (whole && embedded.length === 1) return keys;
		for (const { link } of embedded) {
			const key = objectKeyFromStoredUrl(link, isStorageHost);
			if (key) keys.add(key);
		}
	} else if (Array.isArray(value)) {
		for (const entry of value) collectStoredKeys(entry, keys, isStorageHost);
	} else if (value && typeof value === 'object' && !(value instanceof Date)) {
		for (const entry of Object.values(value)) collectStoredKeys(entry, keys, isStorageHost);
	}
	return keys;
}

export const DEFAULT_PUBLIC_PREFIXES = ['system/', 'placeholders/'];

/**
 * Splits source objects into those linked from a published record (or under an always-public
 * prefix) and the rest, and lists linked keys the source does not have: `destinationOnly` when the
 * destination has them (uploaded on the new site, so absent on the old one after an undo),
 * otherwise `missing` (broken on both).
 *
 * @param {ObjectInfo[]} inventory
 * @param {Set<string>} linkedKeys
 * @param {string[]} publicPrefixes
 * @param {{ has(key: string): boolean }} destinationKeys
 */
export function partitionInventory(
	inventory,
	linkedKeys,
	publicPrefixes = DEFAULT_PUBLIC_PREFIXES,
	destinationKeys = new Set()
) {
	/** @type {ObjectInfo[]} */
	const linked = [];
	/** @type {ObjectInfo[]} */
	const unlinked = [];
	for (const item of inventory) {
		const isPublic =
			linkedKeys.has(item.key) || publicPrefixes.some((prefix) => item.key.startsWith(prefix));
		(isPublic ? linked : unlinked).push(item);
	}
	const sourceKeys = new Set(inventory.map((item) => item.key));
	const absent = [...linkedKeys].filter((key) => !sourceKeys.has(key)).sort();
	const missing = absent.filter((key) => !destinationKeys.has(key));
	const destinationOnly = absent.filter((key) => destinationKeys.has(key));
	return { linked, unlinked, missing, destinationOnly };
}

// Same rule as canViewItemDetail in src/lib/server/public-item.ts: a signed-out visitor can open
// a published item, and a cancelled or closed one that was published before. Unlisted and
// expired items keep their detail page, so their files are public too (scripts/lib/media-policy.mjs).
export const VISIBLE_ITEM = `(status = 'published' or (status in ('cancelled', 'closed') and published_at is not null))`;

/**
 * Every stored file URL column on every row, whatever its status: what the copy into the new
 * site keeps. Files of pending, hidden or rejected records are copied too, so approving a
 * submission on either site finds its image; the site's file route decides at read time who may
 * see them (scripts/lib/media-policy.mjs, which the copy back to the old site applies instead).
 */
export const REFERENCED_URL_QUERIES = {
	events: `select image_url, image_urls, description from events`,
	funding: `select image_url, image_urls, description from funding`,
	jobs: `select image_url, image_urls, description, qualifications, application_instructions, benefits from jobs`,
	toolbox_resources: `select image_url, image_urls, file_url, body, description from toolbox_resources`,
	red_pages_businesses: `select logo_url, image_url, image_urls, description from red_pages_businesses`,
	organizations: `select logo_url, description from organizations`,
	venues: `select image_url, description from venues`,
	user: `select image from "user"`,
	site_settings: `select value from site_settings where key in ('brand_logo_url', 'brand_favicon_url', 'homepage_config', 'homepage_config_draft')`
};

/**
 * Linked keys missing from both buckets that nobody has accounted for. Any of them fails the
 * run; `known` lists the ones already accepted as lost (one key per line, `#` comments).
 *
 * @param {string[]} missing
 * @param {string} [known]
 */
export function unexplainedMissing(missing, known = '') {
	const accepted = new Set(
		known
			.split('\n')
			.map((line) => line.replace(/#.*$/, '').trim())
			.filter(Boolean)
	);
	return missing.filter((key) => !accepted.has(key));
}

// Typed media can point at files outside the folders the new site knows how to serve.
const MEDIA_COLUMN = /^(image|image_url|image_urls|logo_url|file_url|value)$/;
const INLINE_IMAGE = /<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/gi;

/**
 * @param {unknown} value
 * @param {(url: URL) => boolean} isStorageHost
 * @param {Set<string>} addresses
 */
function collectUnsupportedAddresses(value, isStorageHost, addresses) {
	if (Array.isArray(value)) {
		for (const entry of value) collectUnsupportedAddresses(entry, isStorageHost, addresses);
	} else if (value && typeof value === 'object') {
		for (const [key, entry] of Object.entries(value)) {
			if (key === 'imageUrl' || (entry && typeof entry === 'object'))
				collectUnsupportedAddresses(entry, isStorageHost, addresses);
		}
	} else if (typeof value === 'string' && /^(?:https?:)?\/\//i.test(value.trim())) {
		const address = value.trim();
		const url = URL.parse(address.startsWith('//') ? 'https:' + address : address);
		if (url && isStorageHost(url) && !STORED_PATH.test(url.pathname))
			addresses.add(url.origin + url.pathname);
	}
}

/**
 * Every bucket key the queries return, read with `sql` (a postgres.js client or transaction).
 *
 * @param {{ unsafe(query: string): Promise<Record<string, unknown>[]> }} sql
 * @param {(url: URL) => boolean} [isStorageHost]
 * @param {Record<string, string>} [queries]
 * @param {Set<string>} [unsupportedAddresses]
 */
export async function readStoredKeys(
	sql,
	isStorageHost = storageHostMatcher(),
	queries = REFERENCED_URL_QUERIES,
	unsupportedAddresses
) {
	const keys = new Set();
	for (const query of Object.values(queries)) {
		for (const row of await sql.unsafe(query)) {
			for (const [column, raw] of Object.entries(row)) {
				const value = settingValue(raw);
				collectStoredKeys(value, keys, isStorageHost);
				if (!unsupportedAddresses) continue;
				if (MEDIA_COLUMN.test(column)) {
					collectUnsupportedAddresses(value, isStorageHost, unsupportedAddresses);
				} else if (typeof value === 'string') {
					for (const match of value.matchAll(INLINE_IMAGE)) {
						const link = decodeAttributeValue(match[1] ?? match[2] ?? match[3]);
						collectUnsupportedAddresses(link, isStorageHost, unsupportedAddresses);
					}
				}
			}
		}
	}
	return keys;
}

/** Parses JSON setting values so URLs inside them are found; other strings pass through. */
/** @param {unknown} value */
export function settingValue(value) {
	if (typeof value !== 'string' || !/^\s*[[{]/.test(value)) return value;
	try {
		return JSON.parse(value);
	} catch {
		return value;
	}
}
