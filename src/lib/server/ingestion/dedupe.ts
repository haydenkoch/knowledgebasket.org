import { createHash } from 'node:crypto';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { canonicalRecords, sourceRecordLinks } from '$lib/server/db/schema';
import type {
	Coil,
	DedupeCheckResult,
	DedupeLookup,
	DedupeMatch,
	DedupeStrategy,
	NormalizedEvent,
	NormalizedFunding,
	NormalizedJob,
	NormalizedRecord,
	NormalizedRedPagesEntry,
	NormalizedToolboxItem,
	PreviewCandidate,
	SourceLinkMatch
} from './types';

type SourceItem = Pick<PreviewCandidate, 'sourceItemId' | 'sourceItemUrl'>;

const VOLATILE_FIELDS = new Set([
	'organization_id',
	'image_url',
	'last_verified_at',
	'link_healthy'
]);

/**
 * The record as imports wrote it when an unstated job type was stored as full
 * time and a missing deadline as rolling. Matching against it keeps listings
 * imported then from looking new or changed.
 */
function asFirstImported(record: NormalizedRecord): NormalizedRecord {
	if (record.coil === 'jobs' && !record.job_type) return { ...record, job_type: 'full_time' };
	if (record.coil === 'funding' && !record.deadline) return { ...record, is_rolling: true };
	return record;
}

export function contentFingerprint(record: NormalizedRecord): string {
	const cleaned = stripVolatileFields(
		asFirstImported(record) as unknown as Record<string, unknown>
	);
	const canonical = stableStringify(cleaned);
	return createHash('sha256').update(canonical).digest('hex');
}

// Fields filled in from this site's own data rather than the source.
const CHANGE_IGNORED_FIELDS = new Set([
	'organization_id',
	'venue_id',
	'last_verified_at',
	'link_healthy'
]);

/**
 * Identifies one version of an item as the source lists it. Unlike
 * contentFingerprint, which matches the same item across sources, this keeps
 * case and the image so that any edit at the source counts as a change.
 */
export function sourceChangeHash(record: NormalizedRecord): string {
	const kept: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(record as unknown as Record<string, unknown>)) {
		if (CHANGE_IGNORED_FIELDS.has(key) || value === null || value === undefined) continue;
		if (typeof value === 'string') {
			const collapsed = value.replace(/\s+/g, ' ').trim();
			if (collapsed) kept[key] = collapsed;
		} else if (Array.isArray(value)) {
			kept[key] = value
				.filter((entry) => entry !== null && entry !== undefined)
				.map((entry) => (typeof entry === 'string' ? entry.trim() : entry))
				.sort();
		} else {
			kept[key] = value;
		}
	}
	return createHash('sha256').update(stableStringify(kept)).digest('hex');
}

export function legacySourceChangeHash(record: NormalizedRecord): string {
	return sourceChangeHash(asFirstImported(record));
}

/**
 * The hashes earlier imports may have stored for the same listing, when descriptions were kept
 * whole, so that a listing the source has not edited does not look changed.
 */
export function legacySourceChangeHashes(
	record: NormalizedRecord,
	fullDescription: string | null
): string[] {
	const listed = { ...record, description: fullDescription };
	return [legacySourceChangeHash(listed), sourceChangeHash(listed)];
}

export function compositeKey(record: NormalizedRecord): { raw: string; hash: string } {
	let parts: string[];

	switch (record.coil) {
		case 'events':
			parts = eventCompositeKey(record);
			break;
		case 'funding':
			parts = fundingCompositeKey(record);
			break;
		case 'jobs':
			parts = jobCompositeKey(record);
			break;
		case 'red_pages':
			parts = redPagesCompositeKey(record);
			break;
		case 'toolbox':
			parts = toolboxCompositeKey(record);
			break;
		default:
			parts = [normalize((record as unknown as { title: string }).title)];
	}

	const raw = parts.join('|');
	return {
		raw,
		hash: createHash('sha256').update(raw).digest('hex').slice(0, 32)
	};
}

export async function runDedupeStrategies(
	strategies: DedupeStrategy[],
	record: NormalizedRecord,
	sourceId: string,
	lookup: DedupeLookup,
	options?: {
		externalId?: string | null;
		sourceItemUrl?: string | null;
		sourceContentHash?: string | null;
		legacyContentHashes?: string[];
	}
): Promise<DedupeCheckResult> {
	// An item this source already published is identified by its own link, so
	// a changed listing is an update rather than a duplicate of the old version.
	// Items without a source id fall back to the item URL the source listed.
	const sourceItemId = options?.externalId ?? null;
	const sourceItemUrl = options?.sourceItemUrl ?? null;
	if ((sourceItemId || sourceItemUrl) && lookup.bySourceLink) {
		const link = await lookup.bySourceLink(sourceId, { sourceItemId, sourceItemUrl });
		if (link) {
			const changed = Boolean(
				link.contentHash &&
				options?.sourceContentHash &&
				link.contentHash !== options.sourceContentHash &&
				!options.legacyContentHashes?.includes(link.contentHash)
			);
			return {
				result: changed ? 'update' : 'duplicate',
				match: {
					strategy: 'external_id',
					canonicalRecordId: link.canonicalRecordId,
					confidence: 1,
					canonicalTitle: link.canonicalTitle,
					publishedRecordId: link.publishedRecordId
				},
				strategyUsed: 'external_id',
				sourceLink: { id: link.linkId, contentHash: link.contentHash }
			};
		}
	}

	const fingerprint = contentFingerprint(record);
	const key = compositeKey(record);
	const normalizedUrl = normalizeUrl(record.url);

	for (const strategy of strategies) {
		let match: DedupeMatch | null = null;

		switch (strategy) {
			case 'content_hash':
				match = await lookup.byFingerprint(record.coil, fingerprint);
				break;
			case 'composite_key':
				match = await lookup.byCompositeKey(record.coil, key.hash);
				break;
			case 'url_match':
				if (normalizedUrl) {
					match = await lookup.byUrl(record.coil, normalizedUrl);
				}
				break;
			case 'external_id':
				if (options?.externalId) {
					match = await lookup.byExternalId(sourceId, options.externalId);
				}
				break;
			case 'title_fuzzy':
				// Identical titles can belong to different dates or organizations.
				// Check stronger identifiers first, regardless of the configured order.
				continue;
		}

		if (!match) continue;

		if (match.confidence >= 0.995) {
			return { result: 'duplicate', match, strategyUsed: strategy };
		}
		if (match.confidence >= 0.85) {
			return { result: 'update', match, strategyUsed: strategy };
		}
		return { result: 'ambiguous', match, strategyUsed: strategy };
	}

	if (strategies.includes('title_fuzzy')) {
		const match = await lookup.byTitleSimilarity(record.coil, record.title, 0.85);
		if (match) return { result: 'ambiguous', match, strategyUsed: 'title_fuzzy' };
	}
	return { result: 'new', match: null, strategyUsed: null };
}

/** What identifies an item at its source: the source's own id or, without one, its URL. */
export function sourceItemKey(item: SourceItem): string | null {
	if (item.sourceItemId) return `id ${item.sourceItemId}`;
	return item.sourceItemUrl ? `url ${item.sourceItemUrl}` : null;
}

/** The link to the listing each item was published as, by `sourceItemKey`, in one query. */
export async function readSourceLinks(sourceId: string, items: SourceItem[]) {
	const links = new Map<string, SourceLinkMatch>();
	const ids = items.flatMap((item) => item.sourceItemId || []);
	const urls = items.flatMap((item) => (!item.sourceItemId && item.sourceItemUrl) || []);
	if (!ids.length && !urls.length) return links;
	const rows = await db
		.select({
			item: {
				sourceItemId: sourceRecordLinks.sourceItemId,
				sourceItemUrl: sourceRecordLinks.sourceItemUrl
			},
			link: {
				linkId: sourceRecordLinks.id,
				contentHash: sourceRecordLinks.contentHash,
				canonicalRecordId: canonicalRecords.id,
				canonicalTitle: canonicalRecords.canonicalTitle,
				publishedRecordId: canonicalRecords.publishedRecordId
			}
		})
		.from(sourceRecordLinks)
		.innerJoin(canonicalRecords, eq(sourceRecordLinks.canonicalRecordId, canonicalRecords.id))
		.where(
			and(
				eq(sourceRecordLinks.sourceId, sourceId),
				or(
					inArray(sourceRecordLinks.sourceItemId, ids),
					and(
						isNull(sourceRecordLinks.sourceItemId),
						inArray(sourceRecordLinks.sourceItemUrl, urls)
					)
				)
			)
		)
		.orderBy(sql`${sourceRecordLinks.lastSyncAt} desc nulls last`);
	// An item can have several links; the one synced last counts.
	for (const { item, link } of rows) {
		const key = sourceItemKey(item);
		if (key && !links.has(key)) links.set(key, link);
	}
	return links;
}

export function createDedupeLookup(): DedupeLookup {
	// One lookup lives for one preview. Only load titles when fuzzy matching is enabled.
	const titles = new Map<
		Coil,
		Pick<typeof canonicalRecords.$inferSelect, 'id' | 'canonicalTitle' | 'publishedRecordId'>[]
	>();
	return {
		async byFingerprint(coil, fingerprint) {
			const [row] = await db
				.select({
					id: canonicalRecords.id,
					canonicalTitle: canonicalRecords.canonicalTitle,
					publishedRecordId: canonicalRecords.publishedRecordId
				})
				.from(canonicalRecords)
				.where(
					and(eq(canonicalRecords.coil, coil), eq(canonicalRecords.contentFingerprint, fingerprint))
				)
				.limit(1);

			return row
				? {
						strategy: 'content_hash',
						canonicalRecordId: row.id,
						confidence: 1,
						canonicalTitle: row.canonicalTitle,
						publishedRecordId: row.publishedRecordId
					}
				: null;
		},

		async byCompositeKey(coil, compositeHash) {
			const [row] = await db
				.select({
					id: canonicalRecords.id,
					canonicalTitle: canonicalRecords.canonicalTitle,
					publishedRecordId: canonicalRecords.publishedRecordId
				})
				.from(canonicalRecords)
				.where(
					and(eq(canonicalRecords.coil, coil), eq(canonicalRecords.compositeKey, compositeHash))
				)
				.limit(1);

			return row
				? {
						strategy: 'composite_key',
						canonicalRecordId: row.id,
						confidence: 0.92,
						canonicalTitle: row.canonicalTitle,
						publishedRecordId: row.publishedRecordId
					}
				: null;
		},

		async byUrl(coil, url) {
			const [row] = await db
				.select({
					id: canonicalRecords.id,
					canonicalTitle: canonicalRecords.canonicalTitle,
					publishedRecordId: canonicalRecords.publishedRecordId
				})
				.from(canonicalRecords)
				.where(and(eq(canonicalRecords.coil, coil), eq(canonicalRecords.canonicalUrl, url)))
				.limit(1);

			return row
				? {
						strategy: 'url_match',
						canonicalRecordId: row.id,
						confidence: 1,
						canonicalTitle: row.canonicalTitle,
						publishedRecordId: row.publishedRecordId
					}
				: null;
		},

		async byExternalId(sourceId, externalId) {
			const [row] = await db
				.select({
					id: canonicalRecords.id,
					canonicalTitle: canonicalRecords.canonicalTitle,
					publishedRecordId: canonicalRecords.publishedRecordId
				})
				.from(sourceRecordLinks)
				.innerJoin(canonicalRecords, eq(sourceRecordLinks.canonicalRecordId, canonicalRecords.id))
				.where(
					and(
						eq(sourceRecordLinks.sourceId, sourceId),
						eq(sourceRecordLinks.sourceItemId, externalId)
					)
				)
				.limit(1);

			return row
				? {
						strategy: 'external_id',
						canonicalRecordId: row.id,
						confidence: 1,
						canonicalTitle: row.canonicalTitle,
						publishedRecordId: row.publishedRecordId
					}
				: null;
		},

		async bySourceLink(sourceId, item) {
			return (await readSourceLinks(sourceId, [item])).get(sourceItemKey(item) ?? '') ?? null;
		},

		async byTitleSimilarity(coil, title, threshold = 0.85) {
			const normalizedTitle = normalize(title);
			if (!normalizedTitle) return null;
			let rows = titles.get(coil);
			if (!rows) {
				rows = await db
					.select({
						id: canonicalRecords.id,
						canonicalTitle: canonicalRecords.canonicalTitle,
						publishedRecordId: canonicalRecords.publishedRecordId
					})
					.from(canonicalRecords)
					.where(eq(canonicalRecords.coil, coil))
					.orderBy(canonicalRecords.id);
				titles.set(coil, rows);
			}
			let best: DedupeMatch | null = null;
			for (const row of rows) {
				const confidence = titleSimilarity(normalizedTitle, normalize(row.canonicalTitle));
				if (confidence < threshold) continue;
				if (!best || confidence > best.confidence) {
					best = {
						strategy: 'title_fuzzy',
						canonicalRecordId: row.id,
						confidence,
						canonicalTitle: row.canonicalTitle,
						publishedRecordId: row.publishedRecordId
					};
				}
			}

			return best;
		}
	};
}

export function normalizeUrl(url: string | null | undefined): string | null {
	if (!url) return null;
	try {
		const parsed = new URL(url.trim());
		parsed.hash = '';
		for (const key of [...parsed.searchParams.keys()]) {
			if (key.toLowerCase().startsWith('utm_')) parsed.searchParams.delete(key);
		}
		const normalized = parsed.toString().replace(/\/$/, '');
		return normalized || null;
	} catch {
		return url.trim() || null;
	}
}

function stripVolatileFields(obj: Record<string, unknown>): Record<string, unknown> {
	const result: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(obj)) {
		if (VOLATILE_FIELDS.has(key)) continue;
		if (value === null || value === undefined) continue;

		if (typeof value === 'string') {
			const normalized = value.replace(/\s+/g, ' ').trim().toLowerCase();
			if (normalized) result[key] = normalized;
			continue;
		}

		if (Array.isArray(value)) {
			const sorted = value
				.map((entry) => (typeof entry === 'string' ? entry.toLowerCase().trim() : entry))
				.filter((entry) => entry !== null && entry !== undefined)
				.sort();
			if (sorted.length > 0) result[key] = sorted;
			continue;
		}

		if (typeof value === 'object') {
			const nested = stripVolatileFields(value as Record<string, unknown>);
			if (Object.keys(nested).length > 0) result[key] = nested;
			continue;
		}

		result[key] = value;
	}

	return result;
}

function stableStringify(value: unknown): string {
	if (value === null || value === undefined) return '';
	if (typeof value !== 'object') return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(',')}]`;

	const keys = Object.keys(value as Record<string, unknown>).sort();
	const pairs = keys.map((key) => {
		const entry = (value as Record<string, unknown>)[key];
		return `${JSON.stringify(key)}:${stableStringify(entry)}`;
	});
	return `{${pairs.join(',')}}`;
}

function eventCompositeKey(record: NormalizedEvent): string[] {
	return [
		normalize(record.title),
		record.start_date ?? '',
		record.is_virtual ? 'virtual' : normalize(record.location_city ?? record.location_name ?? '')
	];
}

function fundingCompositeKey(record: NormalizedFunding): string[] {
	return [
		normalize(record.title),
		// No deadline keys as it did when that was always stored as rolling.
		record.is_rolling || !record.deadline ? 'rolling' : record.deadline,
		normalize(record.funder_name ?? '')
	];
}

function jobCompositeKey(record: NormalizedJob): string[] {
	return [
		normalize(record.title),
		normalize(record.organization_name ?? ''),
		record.is_remote ? 'remote' : normalize(record.location_state ?? '')
	];
}

function redPagesCompositeKey(record: NormalizedRedPagesEntry): string[] {
	return [normalize(record.title), normalize(record.city ?? ''), normalize(record.state ?? '')];
}

function toolboxCompositeKey(record: NormalizedToolboxItem): string[] {
	return [normalize(record.title), normalize(record.publisher ?? ''), record.resource_type];
}

function normalize(value: string): string {
	const lower = value.toLowerCase().replace(/&/g, ' and ');
	const latin = lower
		.replace(/[^a-z0-9]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	// A title in another script (Cherokee syllabics, for one) has no a-z at all.
	// Keep its own letters so different titles do not collapse into one key.
	// Latin titles keep the key already stored for them.
	return (
		latin ||
		lower
			.replace(/[^\p{L}\p{N}]+/gu, ' ')
			.replace(/\s+/g, ' ')
			.trim()
	);
}

function titleSimilarity(left: string, right: string): number {
	if (!left || !right) return 0;
	if (left === right) return 1;

	const leftTokens = new Set(left.split(' ').filter(Boolean));
	const rightTokens = new Set(right.split(' ').filter(Boolean));
	if (leftTokens.size === 0 || rightTokens.size === 0) return 0;

	let intersection = 0;
	for (const token of leftTokens) {
		if (rightTokens.has(token)) intersection += 1;
	}

	return (2 * intersection) / (leftTokens.size + rightTokens.size);
}
