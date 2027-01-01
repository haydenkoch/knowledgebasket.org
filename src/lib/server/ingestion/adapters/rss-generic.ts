import { isDeadlinePast } from '../../../utils/deadline';
import { decodeHtmlEntities } from '$lib/utils/format';
import { load } from 'cheerio';
import { XMLParser } from 'fast-xml-parser';
import { normalizeUrl } from '../dedupe';
import {
	cleanText,
	extractPath,
	fetchText,
	inferFeedUrlFromHtml,
	jobLocation,
	parseDateDetail,
	parseDateField,
	parseDateLike,
	requireEventDate,
	selectSourceUrl,
	splitTags,
	statedJobType,
	statesRolling
} from '../shared';
import type {
	AdapterConfig,
	ConfigValidationResult,
	FetchResult,
	IngestionAdapter,
	NormalizeResult,
	NormalizedEvent,
	NormalizedFunding,
	NormalizedJob,
	NormalizedToolboxItem,
	ParseResult,
	ParsedItem,
	SourceRecord
} from '../types';

type RssAdapterConfig = AdapterConfig & {
	feedUrl?: string;
	maxItems?: number;
	itemsPath?: string;
	fieldMap?: Record<string, string | string[]>;
	descriptionSelector?: string;
	sourceItemIdPath?: string | string[];
	/** For a feed that lists one employer's own jobs. */
	defaultEmployer?: string;
	defaultState?: string;
};

const parser = new XMLParser({
	ignoreAttributes: false,
	attributeNamePrefix: '',
	parseTagValue: false,
	processEntities: false,
	parseAttributeValue: false,
	removeNSPrefix: true,
	textNodeName: 'text'
});

export const rssGenericAdapter: IngestionAdapter = {
	adapterType: 'rss_generic',
	displayName: 'Generic RSS/Atom Feed',
	supportedCoils: ['events', 'funding', 'jobs', 'toolbox'],

	async fetch(source): Promise<FetchResult> {
		const config = source.adapterConfig as RssAdapterConfig;
		const initialUrl = selectSourceUrl(source, config);
		const initial = await fetchText(initialUrl, {
			accept:
				'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8, */*;q=0.5'
		});
		if (!initial.success || !initial.rawContent) return initial;

		const contentType = initial.headers['content-type']?.toLowerCase() ?? '';
		const looksLikeFeed =
			contentType.includes('xml') ||
			initial.rawContent.trim().startsWith('<?xml') ||
			initial.rawContent.includes('<rss') ||
			initial.rawContent.includes('<feed');

		if (looksLikeFeed) return initial;

		const feedUrl = inferFeedUrlFromHtml(initial.rawContent, initialUrl);
		if (!feedUrl) {
			return {
				...initial,
				success: false,
				status: 'failure',
				rawContent: null,
				contentHash: null,
				errorCategory: 'not_found',
				errorMessage: 'No RSS or Atom feed could be discovered from the source page.'
			};
		}

		return fetchText(feedUrl, {
			accept:
				'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5'
		});
	},

	async parse(rawContent, config): Promise<ParseResult> {
		try {
			const parsed = parser.parse(rawContent) as Record<string, unknown>;
			const source = getItemsFromFeed(parsed);
			const items = source.items
				.slice(
					0,
					typeof (config as RssAdapterConfig).maxItems === 'number'
						? Number((config as RssAdapterConfig).maxItems)
						: 100
				)
				.map((item) => toParsedItem(item, source.feedTitle, config as RssAdapterConfig));

			return {
				success: true,
				items,
				totalFound: items.length,
				errors: []
			};
		} catch (error) {
			return {
				success: false,
				items: [],
				totalFound: 0,
				errors: [
					{
						itemIndex: null,
						message: error instanceof Error ? error.message : 'Failed to parse RSS/Atom feed',
						context: 'rss.parse'
					}
				]
			};
		}
	},

	async normalize(items, coil, config): Promise<NormalizeResult> {
		const records: Array<
			NormalizedEvent | NormalizedFunding | NormalizedJob | NormalizedToolboxItem
		> = [];
		const errors: NormalizeResult['errors'] = [];

		items.forEach((item, index) => {
			try {
				if (coil === 'events') {
					records.push(normalizeEvent(item, config));
					return;
				}
				if (coil === 'funding') {
					records.push(normalizeFunding(item));
					return;
				}
				if (coil === 'jobs') {
					records.push(normalizeJob(item, config as RssAdapterConfig));
					return;
				}
				if (coil === 'toolbox') {
					records.push(normalizeToolbox(item));
					return;
				}
				throw new Error(`RSS adapter does not support ${coil}`);
			} catch (error) {
				errors.push({
					itemIndex: index,
					message: error instanceof Error ? error.message : 'Normalization failed',
					field: null,
					rawValue: item.fields
				});
			}
		});

		return {
			success: errors.length === 0,
			records,
			errors
		};
	},

	validateConfig(config, source): ConfigValidationResult {
		const candidateUrl = selectSourceUrl(source as SourceRecord, config);
		const errors: string[] = [];
		const warnings: string[] = [];
		try {
			new URL(candidateUrl);
		} catch {
			errors.push('RSS source needs a valid feed URL or source URL.');
		}
		const rssConfig = config as RssAdapterConfig;
		if (!rssConfig.fieldMap || Object.keys(rssConfig.fieldMap).length === 0) {
			warnings.push('No RSS field map configured; generic feed mapping will be used.');
		}
		return { valid: errors.length === 0, errors, warnings };
	}
};

function cleanFeedText(value: string | null) {
	// Unescape markup before cleanText strips tags and decodes the remaining text.
	return cleanText(value?.replace(/&lt;\/?[a-z][\s\S]*?&gt;/gi, decodeHtmlEntities));
}

function getItemsFromFeed(feed: Record<string, unknown>) {
	const rss = feed.rss as { channel?: Record<string, unknown> } | undefined;
	if (rss?.channel) {
		return {
			feedTitle: cleanFeedText(readString(rss.channel.title)),
			items: asArray(rss.channel.item)
		};
	}

	const atom = feed.feed as Record<string, unknown> | undefined;
	if (atom) {
		return {
			feedTitle: cleanFeedText(readString(atom.title)),
			items: asArray(atom.entry)
		};
	}

	return { feedTitle: null, items: [] as Record<string, unknown>[] };
}

function toParsedItem(
	item: Record<string, unknown>,
	feedTitle: string | null,
	config: RssAdapterConfig
): ParsedItem {
	const readMapped = (key: string) => readMappedValue(item, config.fieldMap?.[key]);
	const rawLink = readString(readMapped('url')) ?? extractLink(item.link);
	const link = rawLink ? normalizeUrl(decodeHtmlEntities(rawLink)) : null;
	const rawGuid = readString(readMapped('guid')) ?? readString(item.guid);
	const guid = rawGuid ? decodeHtmlEntities(rawGuid) : null;
	const mappedId =
		readString(readMapped('source_item_id')) ??
		readMappedSourceItemId(item, config.sourceItemIdPath);
	const description = [
		readString(readMapped('description')),
		// <content:encoded>: the parser drops namespace prefixes.
		readString(item.encoded),
		readString(item.content),
		readString(item.summary),
		readString(item.description)
	]
		.map((value) =>
			cleanFeedText(selectDescription(value, config.descriptionSelector))?.replace(
				/(?:^|\s+)The post (?:(?!\bThe post ).)+? appeared first on .+\.\s*$/i,
				''
			)
		)
		.find(Boolean);
	return {
		fields: {
			title: cleanFeedText(readString(readMapped('title')) ?? readString(item.title)),
			description: description || null,
			url: link,
			published_at:
				parseDateLike(readMapped('published_at')) ??
				parseDateLike(item.pubDate) ??
				parseDateLike(item.published) ??
				parseDateLike(item.updated) ??
				null,
			deadline: parseDateLike(readMapped('deadline')),
			deadline_text: cleanFeedText(readString(readMapped('deadline'))),
			start_date: parseDateField(readMapped('start_date')),
			event_date: parseDateField(readMapped('event_date')),
			location: cleanFeedText(readString(readMapped('location'))),
			employer: cleanFeedText(readString(readMapped('employer'))),
			categories: extractCategories(readMapped('categories') ?? item.category),
			// <job_listing:job_type>: the parser drops the prefix.
			job_type: extractCategories(readMapped('job_type') ?? item.job_type).join(', '),
			author:
				cleanFeedText(readString(readMapped('author'))) ??
				cleanFeedText(readString(item.creator)) ??
				cleanFeedText(readString(item.author)) ??
				cleanFeedText(readNestedString(item.author, 'name')),
			feed_title: cleanFeedText(readString(readMapped('feed_title'))) ?? feedTitle,
			guid
		},
		sourceItemId: mappedId ? decodeHtmlEntities(mappedId) : (guid ?? link),
		sourceItemUrl: link
	};
}

function selectDescription(value: string | null, selector?: string) {
	if (!value || !selector) return value;
	// Feed markup can come wrapped in CDATA or escaped as XML text.
	const $ = load(value.includes('<') ? value : decodeHtmlEntities(value));
	return $(selector).first().html() ?? null;
}

function readMappedValue(record: Record<string, unknown>, mapping: string | string[] | undefined) {
	if (!mapping) return null;
	for (const path of Array.isArray(mapping) ? mapping : [mapping]) {
		// Field maps name elements as the feed writes them ("content:encoded",
		// "dc:creator"); the parsed item holds them without the prefix.
		const value =
			extractPath(record, path) ?? extractPath(record, path.replace(/(^|\.)[\w-]+:/g, '$1'));
		if (value !== null && value !== undefined && value !== '') return value;
	}
	return null;
}

function readMappedSourceItemId(
	record: Record<string, unknown>,
	path: string | string[] | undefined
) {
	const value = readMappedValue(record, path);
	if (typeof value === 'string' && value.trim()) return value.trim();
	return null;
}

function normalizeEvent(item: ParsedItem, config?: AdapterConfig): NormalizedEvent {
	const title = readString(item.fields.title) ?? 'Untitled event';
	const date =
		parseDateDetail(item.fields.start_date) ??
		parseDateDetail(item.fields.event_date) ??
		parseDateDetail(item.fields.published_at);
	const startDate = requireEventDate(date?.iso ?? null, config);
	const url = normalizeUrl(readString(item.fields.url));
	const description = readString(item.fields.description);
	const categories = splitTags(item.fields.categories);

	return {
		coil: 'events',
		title,
		description,
		url,
		organization_name: readString(item.fields.feed_title),
		organization_id: null,
		tags: categories,
		region: null,
		image_url: null,
		start_date: startDate,
		end_date: null,
		start_time: startDate || null,
		end_time: null,
		is_all_day: Boolean(date?.dateOnly),
		timezone: null,
		location_name: readString(item.fields.location),
		location_address: null,
		location_city: null,
		location_state: null,
		location_zip: null,
		// A feed does not say an event is online; the article link is not a join link.
		is_virtual: false,
		virtual_url: null,
		is_recurring: false,
		recurrence_rule: null,
		event_type: categories[0] ?? null,
		registration_url: null,
		cost: null
	};
}

function normalizeFunding(item: ParsedItem): NormalizedFunding {
	const deadline = parseDateLike(item.fields.deadline);
	const title = readString(item.fields.title) ?? 'Untitled funding';
	const url = normalizeUrl(readString(item.fields.url));
	const description = readString(item.fields.description);

	return {
		coil: 'funding',
		title,
		description,
		url,
		organization_name: readString(item.fields.feed_title),
		organization_id: null,
		tags: splitTags(item.fields.categories),
		region: null,
		image_url: null,
		funding_type: 'grant',
		amount_min: null,
		amount_max: null,
		amount_description: null,
		deadline,
		is_rolling:
			deadline === null &&
			statesRolling(
				[item.fields.deadline_text, ...splitTags(item.fields.categories)],
				[title, description]
			),
		eligibility: null,
		funder_name: readString(item.fields.feed_title),
		funder_url: null,
		application_url: url,
		opportunity_number: readString(item.fields.guid),
		cfda_number: null,
		status: isDeadlinePast(deadline) ? 'closed' : 'open'
	};
}

function normalizeJob(item: ParsedItem, config: RssAdapterConfig): NormalizedJob {
	const url = normalizeUrl(readString(item.fields.url));
	return {
		coil: 'jobs',
		title: readString(item.fields.title) ?? 'Untitled job',
		description: readString(item.fields.description),
		url,
		organization_name: readString(item.fields.employer) ?? readString(config.defaultEmployer),
		organization_id: null,
		tags: splitTags(item.fields.categories),
		region: null,
		image_url: null,
		job_type: statedJobType(item.fields.job_type, splitTags(item.fields.categories)),
		salary_min: null,
		salary_max: null,
		salary_period: null,
		salary_description: null,
		...jobLocation(item.fields.location, config.defaultState),
		is_hybrid: false,
		closing_date: parseDateLike(item.fields.deadline),
		posted_date: parseDateLike(item.fields.published_at),
		indian_preference: false,
		department: null,
		application_url: url,
		contact_email: null
	};
}

function normalizeToolbox(item: ParsedItem): NormalizedToolboxItem {
	const url = normalizeUrl(readString(item.fields.url));
	return {
		coil: 'toolbox',
		title: readString(item.fields.title) ?? 'Untitled resource',
		description: readString(item.fields.description),
		url,
		organization_name: readString(item.fields.feed_title),
		organization_id: null,
		tags: splitTags(item.fields.categories),
		region: null,
		image_url: null,
		resource_type: 'other',
		format: inferToolboxFormat(url),
		topics: splitTags(item.fields.categories),
		publisher: readString(item.fields.feed_title),
		publication_date: parseDateLike(item.fields.published_at),
		last_verified_at: new Date().toISOString(),
		link_healthy: Boolean(url),
		file_size: null
	};
}

function inferToolboxFormat(url: string | null) {
	if (!url) return 'html' as const;
	if (/\.pdf$/i.test(url)) return 'pdf' as const;
	if (/\.(mp4|mov)$|^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be)\//i.test(url))
		return 'video' as const;
	return 'html' as const;
}

function asArray(value: unknown): Record<string, unknown>[] {
	if (Array.isArray(value)) {
		return value.filter(
			(entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object'
		);
	}
	if (value && typeof value === 'object') return [value as Record<string, unknown>];
	return [];
}

function readString(value: unknown): string | null {
	if (typeof value === 'string' && value.trim()) return value.trim();
	if (
		value &&
		typeof value === 'object' &&
		typeof (value as { text?: unknown }).text === 'string'
	) {
		const text = (value as { text: string }).text.trim();
		return text || null;
	}
	return null;
}

function readNestedString(value: unknown, key: string): string | null {
	if (!value || typeof value !== 'object') return null;
	return readString((value as Record<string, unknown>)[key]);
}

function extractLink(value: unknown): string | null {
	if (typeof value === 'string') return value.trim() || null;
	if (Array.isArray(value)) {
		// Atom: the page link is rel="alternate" (or has no rel). Links such as
		// rel="self" and rel="replies" point at feeds, so they come last.
		const pageLinks = value.filter((entry) => {
			const rel = entry && typeof entry === 'object' ? (entry as { rel?: unknown }).rel : null;
			return rel == null || rel === 'alternate';
		});
		for (const entry of [...pageLinks, ...value]) {
			const found = extractLink(entry);
			if (found) return found;
		}
		return null;
	}
	if (value && typeof value === 'object') {
		const record = value as Record<string, unknown>;
		return readString(record.href) ?? readString(record.url) ?? readString(record.text);
	}
	return null;
}

function extractCategories(value: unknown): string[] {
	if (Array.isArray(value)) {
		return value.flatMap((entry) => extractCategories(entry));
	}
	if (typeof value === 'string') return splitTags(value).map(decodeHtmlEntities);
	if (value && typeof value === 'object') {
		const record = value as Record<string, unknown>;
		return splitTags(
			readString(record.text) ?? readString(record.term) ?? readString(record.label)
		).map(decodeHtmlEntities);
	}
	return [];
}
