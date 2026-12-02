import { randomBytes } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { error } from '@sveltejs/kit';
import collection from '../../../infra/wordpress/blocks/homepage-collection/block.json';
import { decodeCollectionItems } from '$lib/data/wordpress-collection';
import hero from '../../../infra/wordpress/blocks/homepage-hero/block.json';
import events from '../../../infra/wordpress/blocks/homepage-events/block.json';
import funding from '../../../infra/wordpress/blocks/homepage-funding/block.json';
import organization from '../../../infra/wordpress/blocks/homepage-organization/block.json';
import search from '../../../infra/wordpress/blocks/homepage-search/block.json';
import type { WordPressHomepage, WordPressHomepageBlock } from '$lib/data/wordpress-homepage';
import { signWordPressRequest } from './wordpress-protocol';
import { sanitizeRichTextHtml } from './sanitize-rich-text';
import { queryEventsForHomepage } from './events';
import { queryFundingForHomepage } from './funding';
import { wordpressPage } from './wordpress-content';
import { stripHtml } from '$lib/utils/format';
import { resolveAbsoluteUrl } from '$lib/config/public-assets';

type AttributeSchema = {
	type: string;
	enum?: readonly unknown[];
	minimum?: number;
	maximum?: number;
	items?: { type: string; enum?: readonly unknown[] };
	maxItems?: number;
	uniqueItems?: boolean;
};
const schemas: Record<string, Record<string, AttributeSchema>> = {
	collection: collection.attributes,
	hero: hero.attributes,
	events: events.attributes,
	funding: funding.attributes,
	organization: organization.attributes,
	search: search.attributes
};
const httpUrl = (value: string) => /^https?:\/\/[^\s]+$/i.test(value);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function decodeWordPressHomepage(value: unknown): WordPressHomepage | null {
	const fail = () => error(503, 'WordPress returned an invalid homepage.');
	if (!value || typeof value !== 'object') throw fail();
	const envelope = value as Record<string, unknown>;
	if (envelope.version !== 1) throw fail();
	if (envelope.page === null) return null;
	const blocks = (envelope.page as { blocks?: unknown } | undefined)?.blocks;
	if (!Array.isArray(blocks) || !blocks.length || blocks.length > 24) throw fail();
	const ids = new Set<string>();
	let searchCount = 0;
	const normalized = blocks.map((raw, index): WordPressHomepageBlock => {
		if (
			!raw ||
			typeof raw !== 'object' ||
			typeof raw.id !== 'string' ||
			!/^block-\d+$/.test(raw.id) ||
			ids.has(raw.id)
		)
			throw fail();
		ids.add(raw.id);
		if ((index === 0) !== (raw.type === 'hero')) throw fail();
		if (raw.type === 'search' && ++searchCount > 1) throw fail();
		if (raw.type === 'content') {
			if (typeof raw.html !== 'string' || raw.html.length > 131072) throw fail();
			return { id: raw.id, type: 'content', html: sanitizeRichTextHtml(raw.html) ?? '' };
		}
		const schema = Object.hasOwn(schemas, raw.type) ? schemas[raw.type] : null;
		if (!schema || !raw.attributes || typeof raw.attributes !== 'object') throw fail();
		const attributes: Record<string, unknown> = {};
		for (const [key, rule] of Object.entries(schema)) {
			const entry = raw.attributes[key];
			if (rule.type === 'integer' || rule.type === 'number') {
				if (
					typeof entry !== 'number' ||
					!Number.isFinite(entry) ||
					(rule.type === 'integer' && !Number.isSafeInteger(entry)) ||
					entry < rule.minimum! ||
					entry > rule.maximum!
				)
					throw fail();
			} else if (rule.type === 'array') {
				if (
					!Array.isArray(entry) ||
					entry.length > (rule.maxItems ?? 0) ||
					(rule.uniqueItems && new Set(entry).size !== entry.length) ||
					entry.some(
						(item) => typeof item !== rule.items?.type || !rule.items?.enum?.includes(item)
					)
				)
					throw fail();
			} else if (typeof entry !== rule.type) throw fail();
			if (rule.enum && !rule.enum.includes(entry)) throw fail();
			if (typeof entry === 'string') {
				if (entry.length > (key === 'description' ? 1500 : 500)) throw fail();
				if (key === 'imageUrl' && entry && !httpUrl(entry)) throw fail();
				if (key === 'organizationId' && entry && !uuid.test(entry)) throw fail();
				if (key === 'title' && !entry.trim()) throw fail();
			}
			attributes[key] = entry;
		}
		if (raw.type === 'collection') {
			if (
				!Array.isArray(raw.references) ||
				raw.references.length > 12 ||
				raw.references.some(
					(ref: { kind: string; recordId: string }) =>
						!ref ||
						!['events', 'jobs', 'funding'].includes(ref.kind) ||
						typeof ref.recordId !== 'string' ||
						!uuid.test(ref.recordId)
				) ||
				new Set(raw.references.map((ref: { recordId: string }) => ref.recordId)).size !==
					raw.references.length
			)
				throw fail();
			const items = decodeCollectionItems(raw.items);
			if (!items || items.length > Number(attributes.limit)) throw fail();
			return {
				id: raw.id,
				type: 'collection',
				attributes,
				references: raw.references,
				items
			} as WordPressHomepageBlock;
		}
		return { id: raw.id, type: raw.type, attributes } as WordPressHomepageBlock;
	});
	return { blocks: normalized };
}

export async function readWordPressHomepage(preview = false, cookie?: string) {
	const base = new URL(env.CMS_INTERNAL_URL ?? '');
	if (
		base.protocol !== 'https:' &&
		!(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))
	)
		throw error(503, 'WordPress transport must use HTTPS.');
	const route = preview ? '/kb/v1/homepage/preview' : '/kb/v1/homepage';
	const options: RequestInit = {
		redirect: 'error',
		cache: 'no-store',
		signal: AbortSignal.timeout(5000)
	};
	if (preview) {
		if (!cookie) throw error(401, 'Sign in to preview the homepage.');
		if (!env.CMS_SECRET || env.CMS_SECRET.length < 32)
			throw error(503, 'WordPress preview is not configured.');
		const timestamp = Math.floor(Date.now() / 1000).toString();
		const nonce = randomBytes(32).toString('hex');
		const body = JSON.stringify({ cookie });
		Object.assign(options, {
			method: 'POST',
			body,
			headers: {
				'content-type': 'application/json',
				'x-kb-timestamp': timestamp,
				'x-kb-nonce': nonce,
				'x-kb-signature': signWordPressRequest(route, body, env.CMS_SECRET, timestamp, nonce)
			}
		});
	}
	let response: Response;
	try {
		response = await fetch(new URL(`/wp-json${route}`, base), options);
	} catch {
		throw error(503, 'WordPress homepage is temporarily unavailable.');
	}
	if (preview && [401, 403].includes(response.status))
		throw error(response.status, 'Sign in as an editor to preview this homepage.');
	if (!response.ok) throw error(503, 'WordPress homepage is temporarily unavailable.');
	return decodeWordPressHomepage(await response.json());
}

export async function resolveWordPressHomepage(
	page: WordPressHomepage
): Promise<WordPressHomepage> {
	const collections = new Map<
		string,
		ReturnType<typeof queryEventsForHomepage> | ReturnType<typeof queryFundingForHomepage>
	>();
	const blocks = await Promise.all(
		page.blocks.map(async (block): Promise<WordPressHomepageBlock> => {
			if (block.type === 'events' || block.type === 'funding') {
				const a = block.attributes;
				const key = JSON.stringify([block.type, a.futureOnly, a.searchQuery]);
				if (!collections.has(key)) {
					const opts = {
						limit: 10000,
						sortBy: block.type === 'events' ? 'date' : 'deadline',
						sortDir: 'asc' as const,
						futureOnly: a.futureOnly,
						searchQuery: a.searchQuery
					};
					collections.set(
						key,
						block.type === 'events' ? queryEventsForHomepage(opts) : queryFundingForHomepage(opts)
					);
				}
				const items = (await collections.get(key)!)
					.filter((item) => !a.featuredOnly || item.featured)
					.slice(0, a.limit);
				return { ...block, items } as WordPressHomepageBlock;
			}
			if (block.type === 'organization') {
				if (!block.attributes.organizationId) return { ...block, organization: null };
				const { items } = await wordpressPage<{
					id: string;
					slug: string;
					name: string;
					description?: string;
					logoUrl?: string;
				}>('organizations', { id: block.attributes.organizationId }, 1, 1);
				const row = items[0];
				const logoUrl = resolveAbsoluteUrl(row?.logoUrl);
				return {
					...block,
					attributes: { ...block.attributes, organizationId: row?.id ?? '' },
					organization: row
						? {
								id: row.id,
								slug: row.slug,
								name: row.name,
								description: stripHtml(row.description ?? '').slice(0, 400),
								logoUrl: logoUrl && httpUrl(logoUrl) ? logoUrl : ''
							}
						: null
				};
			}
			return block;
		})
	);
	return { blocks };
}
