// Which stored files anyone may read: the one rule the Worker's file route
// (src/lib/server/media-access.ts) and the copy back to the old site
// (scripts/copy-bucket-to-r2.mjs --to-old-site) both apply. Plain JS, so scripts run it with node.
//
// A file is public when it sits under a public prefix, or when a typed media field of a publicly
// visible record of the right kind holds a link to exactly that key. Typed media fields are image,
// logo, file and avatar columns, image lists, and rich text that the site renders as HTML, where
// only an <img src> or <a href> counts. Plain-text fields (organization and venue descriptions,
// titles, summaries) never publish anything, whatever addresses are typed into them.

import { createHash } from 'node:crypto';
import sanitizeHtml from 'sanitize-html';
import {
	encodeKey,
	parseStoredUrl,
	settingValue,
	storageHostMatcher,
	VISIBLE_ITEM
} from './bucket-copy-plan.mjs';

/**
 * Folders anyone may read without a lookup: site files, placeholders, brand uploads, and
 * organization and venue pages, which have no unpublished state.
 */
export const PUBLIC_MEDIA_PREFIXES = [
	'system/',
	'placeholders/',
	'brand/',
	'organizations/',
	'venues/'
];

/**
 * @typedef {'url' | 'urls' | 'html' | 'homepage'} FieldKind
 * `url` one link, `urls` a JSON list of links, `html` sanitized rich text rendered as HTML (only
 * `<img src>` and `<a href>` count), `homepage` the homepage JSON (only what the live homepage
 * shows: see `homepageLinks`).
 *
 * @typedef {object} PublishingSource
 * @property {string} name
 * @property {string} table
 * @property {string} where Rows a signed-out visitor can see.
 * @property {Record<string, FieldKind>} fields Column -> kind. Every column not listed publishes nothing.
 * @property {string[]} folders Upload folders this source may publish.
 * @property {boolean} otherFolders Whether it may also publish keys outside every upload folder
 *   (old-site `resources/` and other legacy keys).
 * @property {boolean} [ownerTagged] Avatars: a tagged key only as its own account's photo.
 */

/** @type {PublishingSource[]} */
export const PUBLISHING_SOURCES = [
	{
		name: 'events',
		table: 'events',
		where: VISIBLE_ITEM,
		fields: { image_url: 'url', image_urls: 'urls', description: 'html' },
		folders: ['events/'],
		otherFolders: true
	},
	{
		name: 'jobs',
		table: 'jobs',
		where: VISIBLE_ITEM,
		fields: {
			image_url: 'url',
			image_urls: 'urls',
			description: 'html',
			qualifications: 'html',
			application_instructions: 'html',
			benefits: 'html'
		},
		folders: ['jobs/'],
		otherFolders: true
	},
	{
		name: 'funding',
		table: 'funding',
		where: VISIBLE_ITEM,
		fields: { image_url: 'url', image_urls: 'urls', description: 'html' },
		folders: ['funding/'],
		otherFolders: true
	},
	{
		name: 'toolbox',
		table: 'toolbox_resources',
		where: VISIBLE_ITEM,
		fields: {
			image_url: 'url',
			image_urls: 'urls',
			file_url: 'url',
			description: 'html',
			body: 'html'
		},
		folders: ['toolbox/'],
		otherFolders: true
	},
	{
		name: 'red-pages',
		table: 'red_pages_businesses',
		where: VISIBLE_ITEM,
		fields: { logo_url: 'url', image_url: 'url', image_urls: 'urls', description: 'html' },
		folders: ['red-pages/'],
		otherFolders: true
	},
	// Avatars show in the signed-in header and account pages: users who can sign in.
	{
		name: 'avatars',
		table: 'user',
		where: 'banned is not true',
		fields: { image: 'url' },
		folders: ['avatars/'],
		otherFolders: false,
		ownerTagged: true
	},
	// Staff-only settings may show any folder's file except an avatar.
	{
		name: 'brand',
		table: 'site_settings',
		where: `key in ('brand_logo_url', 'brand_favicon_url')`,
		fields: { value: 'url' },
		folders: ['events/', 'jobs/', 'funding/', 'toolbox/', 'red-pages/'],
		otherFolders: true
	},
	{
		name: 'homepage',
		table: 'site_settings',
		where: `key = 'homepage_config'`,
		fields: { value: 'homepage' },
		folders: ['events/', 'jobs/', 'funding/', 'toolbox/', 'red-pages/'],
		otherFolders: true
	}
];

/** Every folder the site uploads into; a key under none of them is a legacy key. */
const UPLOAD_FOLDERS = [
	...new Set([...PUBLIC_MEDIA_PREFIXES, ...PUBLISHING_SOURCES.flatMap((source) => source.folders)])
];

/** @param {string} key @param {PublishingSource} source */
export function mayPublishFolder(key, source) {
	if (source.folders.some((folder) => key.startsWith(folder))) return true;
	return source.otherFolders && !UPLOAD_FOLDERS.some((folder) => key.startsWith(folder));
}

/**
 * Avatar uploads start with a tag derived from the uploader's ID, so every copy an account ever
 * uploaded can be found by prefix. The tag is a hash, so the public URL does not show the user ID.
 *
 * @param {string} userId
 */
export function avatarOwnerPrefix(userId) {
	const tag = createHash('sha256').update(`kb-avatar-owner:${userId}`).digest('hex').slice(0, 20);
	return `avatars/o${tag}-`;
}

const TAGGED_AVATAR = /^avatars\/o[0-9a-f]{20}-/;

export { encodeKey };

// Quotes, backslashes and control characters are escaped differently in each stored form, so the
// Worker's narrowing search could miss a row the copy finds. No upload writes such a key.
/** @param {string} key */
export function isPublishableKey(key) {
	return (
		Boolean(key) &&
		![...key].some((char) => {
			const code = char.charCodeAt(0);
			return char === '"' || char === '\\' || code < 32 || code === 127;
		})
	);
}

/** @param {string} value */
function escapeHtml(value) {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Text that every stored link publishing `key` contains: the key as written raw or encoded, and
 * those as escaped inside HTML. The Worker narrows rows with these before applying the policy.
 *
 * @param {string} key
 */
export function keySearchForms(key) {
	const forms = [key, encodeKey(key)];
	return [...new Set([...forms, ...forms.map(escapeHtml)])];
}

/** @param {string} value */
function decodeAttribute(value) {
	return value
		.replace(/&quot;/g, '"')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&');
}

const LINK_ATTRIBUTE = /<(?:img\s+src|a\s+href)="([^"]*)"/g;

/**
 * The links rich text shows as an image or a link, after the same sanitizing the site applies
 * before rendering it: `<img src>` and `<a href>` only, never text that merely looks like a URL.
 *
 * @param {unknown} html
 */
export function renderedLinks(html) {
	if (typeof html !== 'string' || !html) return [];
	const kept = sanitizeHtml(html, {
		allowedTags: ['img', 'a'],
		allowedAttributes: { img: ['src'], a: ['href'] },
		allowedSchemes: ['http', 'https', 'mailto', 'tel'],
		allowedSchemesAppliedToAttributes: ['href', 'src'],
		allowProtocolRelative: false
	});
	return [...kept.matchAll(LINK_ATTRIBUTE)].map((match) => decodeAttribute(match[1]));
}

/**
 * Links the live homepage shows. Mirrors src/routes/+page.server.ts and +page.svelte: only
 * visible sections and a container's visible children, and only the fields each type renders
 * (an image section's image and link, rich text's content). A section with no type is an
 * events list; a child with none is rich text; containers do not nest.
 *
 * @param {unknown} section @param {boolean} child @param {string[]} links
 */
function sectionLinks(section, child, links) {
	if (!section || typeof section !== 'object') return;
	const { visible, source, coil, content, imageUrl, imageHref, children } =
		/** @type {Record<string, unknown>} */ (section);
	if (visible === false) return;
	const type = source ?? (child ? 'richtext' : (coil ?? 'events'));
	if (type === 'richtext') links.push(...renderedLinks(content));
	// The page draws an image section only when it has an image; its link is that image's link.
	if (type === 'image' && typeof imageUrl === 'string' && imageUrl) {
		links.push(imageUrl);
		if (typeof imageHref === 'string' && imageHref) links.push(imageHref);
	}
	if (type === 'container' && !child && Array.isArray(children)) {
		for (const entry of children) sectionLinks(entry, true, links);
	}
}

/** @param {unknown} list */
const hasEmpty = (list) => Array.isArray(list) && list.some((entry) => entry == null);

/**
 * True when the page parser (src/lib/server/homepage.ts `parseHomepageConfig`) throws on this
 * config and shows its default homepage instead: a null section, container child, or featured
 * item. The policy then publishes nothing from it.
 *
 * @param {Record<string, unknown>} config
 */
function pageFallsBack(config) {
	if (hasEmpty(config.featured) || hasEmpty(config.sections)) return true;
	if (!Array.isArray(config.sections)) return false;
	return config.sections.some((section) => {
		if (typeof section !== 'object') return false;
		const type = section.source ?? section.coil ?? 'events';
		if (type === 'featured') return hasEmpty(section.items);
		if (type !== 'container' || !Array.isArray(section.children)) return false;
		return (
			hasEmpty(section.children) ||
			section.children.some(
				(/** @type {any} */ child) =>
					typeof child === 'object' &&
					(child.source ?? 'richtext') === 'featured' &&
					hasEmpty(child.items)
			)
		);
	});
}

/** @param {unknown} config */
function homepageLinks(config) {
	/** @type {string[]} */
	const links = [];
	if (!config || typeof config !== 'object' || pageFallsBack(/** @type {any} */ (config)))
		return links;
	const { sections } = /** @type {{ sections?: unknown }} */ (config);
	if (Array.isArray(sections)) for (const section of sections) sectionLinks(section, false, links);
	return links;
}

/**
 * Links a field shows, by its kind.
 *
 * @param {FieldKind} kind
 * @param {unknown} value
 * @returns {string[]}
 */
export function fieldLinks(kind, value) {
	switch (kind) {
		case 'url':
			return typeof value === 'string' ? [value] : [];
		case 'urls': {
			const list = settingValue(value);
			return Array.isArray(list) ? list.filter((entry) => typeof entry === 'string') : [];
		}
		case 'html':
			return renderedLinks(value);
		case 'homepage':
			return homepageLinks(settingValue(value));
		default:
			return [];
	}
}

/**
 * The key a link publishes, or null. The link must name the key on a storage host (or as a site
 * path) exactly as it is stored, raw or encoded, so the Worker's search for `keySearchForms` finds
 * it.
 *
 * @param {string} link
 * @param {(url: URL) => boolean} isStorageHost
 */
function publishedKeyOf(link, isStorageHost) {
	const parsed = parseStoredUrl(link, isStorageHost);
	if (!parsed || !isPublishableKey(parsed.key)) return null;
	const written = parsed.prefix === 'resources' ? `resources/${parsed.written}` : parsed.written;
	return written === parsed.key || written === encodeKey(parsed.key) ? parsed.key : null;
}

/**
 * A column's value as Postgres prints it with `::text`, which the Worker's narrowing searches.
 * JSON columns arrive parsed; their strings print the same way (keys with quotes, backslashes or
 * control characters are never public).
 *
 * @param {unknown} value
 */
function storedText(value) {
	if (value == null) return '';
	return typeof value === 'string' ? value : JSON.stringify(value);
}

/**
 * The keys one visible row of `source` publishes. `row` holds the source's fields, plus `id` for
 * avatars. A key counts only if the column's stored text also contains one of its search forms,
 * so the Worker's narrowed search and the copy's full read always agree.
 *
 * @param {PublishingSource} source
 * @param {Record<string, unknown>} row
 * @param {(url: URL) => boolean} isStorageHost
 */
export function publishedKeys(source, row, isStorageHost) {
	const keys = new Set();
	for (const [column, kind] of Object.entries(source.fields)) {
		const text = storedText(row[column]);
		for (const link of fieldLinks(kind, row[column])) {
			const key = publishedKeyOf(link, isStorageHost);
			if (!key || !mayPublishFolder(key, source)) continue;
			if (!keySearchForms(key).some((form) => text.includes(form))) continue;
			if (source.ownerTagged && TAGGED_AVATAR.test(key)) {
				if (typeof row.id !== 'string' || !key.startsWith(avatarOwnerPrefix(row.id))) continue;
			}
			keys.add(key);
		}
	}
	return keys;
}

/** @param {string} name */
function quoteIdent(name) {
	if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unexpected identifier ${name}`);
	return `"${name}"`;
}

/**
 * One read-only query for the visible rows of `sources`, as `{ source, row }` with `row` the
 * source's fields as JSON. `narrowed` keeps only rows where a field's text contains one of the
 * search forms passed as `$1` (a text array).
 *
 * @param {PublishingSource[]} sources
 * @param {{ narrowed?: boolean }} [options]
 */
export function candidateQuery(sources, { narrowed = false } = {}) {
	return sources
		.map((source) => {
			const columns = Object.keys(source.fields).map(quoteIdent);
			const select = [...(source.ownerTagged ? ['"id"'] : []), ...columns].join(', ');
			const mentions = columns
				.map(
					(column) =>
						`exists (select 1 from unnest($1::text[]) f where strpos(${column}::text, f) > 0)`
				)
				.join(' or ');
			const where = narrowed ? `${source.where} and (${mentions})` : source.where;
			return `select '${source.name}' as source, to_jsonb(t) as row from (select ${select} from ${quoteIdent(source.table)} where ${where}) t`;
		})
		.join(' union all ');
}

const SOURCE_BY_NAME = new Map(PUBLISHING_SOURCES.map((source) => [source.name, source]));

/**
 * @typedef {{ source: string, row: Record<string, unknown> }} CandidateRow
 * @param {CandidateRow[]} rows
 * @param {(url: URL) => boolean} isStorageHost
 */
function keysFromRows(rows, isStorageHost) {
	const keys = new Set();
	for (const { source, row } of rows) {
		const owner = SOURCE_BY_NAME.get(source);
		if (owner) for (const key of publishedKeys(owner, row, isStorageHost)) keys.add(key);
	}
	return keys;
}

/** Sources that may publish `key`. */
/** @param {string} key */
export function sourcesFor(key) {
	return PUBLISHING_SOURCES.filter((source) => mayPublishFolder(key, source));
}

/**
 * The hosts whose absolute links count as this site's stored files, for both the Worker and the
 * copy: the asset base and the site itself (plus local and private-network hosts). The old asset
 * host is not one of them: the link rewrite moves those links before launch, and until then
 * neither side publishes through it.
 *
 * @param {{ assetBaseUrl?: string | null, siteOrigin?: string | null }} hosts
 */
export function policyHostMatcher({ assetBaseUrl, siteOrigin }) {
	return storageHostMatcher(
		[assetBaseUrl, siteOrigin].flatMap((value) => {
			try {
				return value ? [new URL(value).host] : [];
			} catch {
				return [];
			}
		})
	);
}

/**
 * Every key the policy makes public (besides the public prefixes): what the copy back to the old
 * site keeps. Read with `sql`, a postgres.js client or transaction.
 *
 * @param {{ unsafe(query: string): Promise<unknown[]> }} sql
 * @param {(url: URL) => boolean} isStorageHost
 */
export async function readPublishedKeys(sql, isStorageHost) {
	const rows = /** @type {CandidateRow[]} */ (await sql.unsafe(candidateQuery(PUBLISHING_SOURCES)));
	return keysFromRows(rows, isStorageHost);
}

/**
 * Whether anyone may read `key`. `fetchRows(query, forms)` runs `candidateQuery` with the search
 * forms as `$1`: the Worker narrows to rows that mention the key, then applies the same rule as
 * readPublishedKeys.
 *
 * @param {string} key
 * @param {(query: string, forms: string[]) => Promise<CandidateRow[]>} fetchRows
 * @param {(url: URL) => boolean} isStorageHost
 */
export async function isPublicKey(key, fetchRows, isStorageHost) {
	if (PUBLIC_MEDIA_PREFIXES.some((prefix) => key.startsWith(prefix))) return true;
	if (!isPublishableKey(key)) return false;
	const sources = sourcesFor(key);
	if (!sources.length) return false;
	const rows = await fetchRows(candidateQuery(sources, { narrowed: true }), keySearchForms(key));
	return keysFromRows(rows, isStorageHost).has(key);
}

/**
 * Objects in the old site's bucket that the policy does not make public, whichever bucket they
 * came from (including files only the old site ever had). The old site serves every object in
 * its bucket to anyone, so each one is exposed there.
 *
 * @param {Iterable<string>} destinationKeys
 * @param {Set<string>} published From readPublishedKeys.
 */
export function exposedInOldBucket(destinationKeys, published) {
	return [...destinationKeys]
		.filter(
			(key) =>
				!published.has(key) && !PUBLIC_MEDIA_PREFIXES.some((prefix) => key.startsWith(prefix))
		)
		.sort();
}
