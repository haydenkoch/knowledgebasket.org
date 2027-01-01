import { isDeadlinePast } from '../../../utils/deadline';
import { load, type CheerioAPI } from 'cheerio';
import { normalizeListedJob } from './job-fields';
import { normalizeUrl } from '../dedupe';
import {
	absoluteUrl,
	cleanText,
	extractPath,
	fetchText,
	findDate,
	findLastDay,
	jobLocation,
	parseDateDetail,
	parseDateField,
	parseDateLike,
	pause,
	requireEventDate,
	selectSourceUrl,
	sha256,
	splitTags,
	statesRolling,
	stateCode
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
	NormalizedRedPagesEntry,
	ParseResult,
	ParsedItem,
	SourceRecord
} from '../types';

type FieldRule = {
	selector: string;
	extract?: 'text' | 'href' | 'src' | 'attribute' | 'html';
	attribute?: string;
	/** A case-insensitive pattern whose first capture is the field value. */
	pattern?: string;
	/** Fixed text put before the value, to build an id from the part a pattern captured. */
	prefix?: string;
	transform?:
		| 'trim'
		| 'lowercase'
		| 'parse_date'
		| 'find_date'
		| 'strip_html'
		/** The state a link's last part starts with: /job-posting/nm-hr-manager/ gives NM. */
		| 'state_from_url';
};

type HtmlSelectorConfig = AdapterConfig & {
	listSelector?: string;
	itemSelector?: string;
	fieldRules?: Record<string, FieldRule>;
	baseUrl?: string;
	maxItems?: number;
	/** For a page that lists one employer's own jobs. */
	defaultEmployer?: string;
	defaultState?: string;
	/** Reads the pages after the first. Reading stops at an empty or repeated page. */
	pagination?: {
		/** The address of page 2 onwards, with {page} where the number goes. */
		url_template: string;
		max_pages: number;
		delay_ms?: number;
	};
	/** Values the page holds only in a JSON script: field name to path within each row. */
	pageData?: { selector: string; items_path: string; fields: Record<string, string> };
	__sourceSlug?: string;
	__sourceUrl?: string;
	__fetchUrl?: string | null;
};

// The most one source can read in a run, whatever its settings say.
const MAX_PAGES = 20;
const MIN_PAGE_DELAY_MS = 1000;
const PAGE_BREAK = '\n<!-- next page -->\n';

type HtmlNode = Parameters<CheerioAPI>[0];
type ExtractTarget = {
	attr(name: string): string | undefined;
	html(): string | null | undefined;
	text(): string;
};

export const htmlSelectorAdapter: IngestionAdapter = {
	adapterType: 'html_selector',
	displayName: 'Generic HTML Selector',
	supportedCoils: ['events', 'funding', 'jobs', 'red_pages'],

	async fetch(source): Promise<FetchResult> {
		const config = source.adapterConfig as HtmlSelectorConfig;
		const read = (url: string) =>
			fetchText(url, { accept: 'text/html, application/xhtml+xml;q=0.9, */*;q=0.8' });
		const first = await read(selectSourceUrl(source, config));
		const pagination = config.pagination;
		if (!first.success || !first.rawContent || !pagination) return first;

		const pages = [first.rawContent];
		const seen = new Set(extractPageItems(first.rawContent, config).map(itemKey));
		const maxPages = Math.min(Number(pagination.max_pages) || 1, MAX_PAGES);
		const delay = Math.max(Number(pagination.delay_ms) || 0, MIN_PAGE_DELAY_MS);
		for (let page = 2; page <= maxPages && seen.size > 0; page += 1) {
			await pause(delay);
			const next = await read(pagination.url_template.replace('{page}', String(page)));
			// Some sites answer 404 past their last page. Any other failure fails the run, so a
			// partial list is never taken for the whole one.
			if (next.httpStatusCode === 404) break;
			if (!next.success || !next.rawContent) return next;
			const fresh = extractPageItems(next.rawContent, config)
				.map(itemKey)
				.filter((key) => !seen.has(key));
			if (fresh.length === 0) break;
			for (const key of fresh) seen.add(key);
			pages.push(next.rawContent);
		}
		const rawContent = pages.join(PAGE_BREAK);
		return {
			...first,
			rawContent,
			contentHash: sha256(rawContent),
			contentSizeBytes: Buffer.byteLength(rawContent, 'utf8')
		};
	},

	async parse(rawContent, config): Promise<ParseResult> {
		try {
			const cfg = config as HtmlSelectorConfig;
			const listed = cfg.pagination
				? // A featured item can be repeated on every page.
					[
						...new Map(
							rawContent
								.split(PAGE_BREAK)
								.flatMap((page) => extractPageItems(page, cfg))
								.map((item) => [itemKey(item), item])
						).values()
					]
				: extractPageItems(rawContent, cfg);
			const items = listed.slice(0, Number(cfg.maxItems ?? 100));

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
						message: error instanceof Error ? error.message : 'Failed to parse HTML source',
						context: 'html.parse'
					}
				]
			};
		}
	},

	async normalize(items, coil, config): Promise<NormalizeResult> {
		const records: Array<
			NormalizedEvent | NormalizedFunding | NormalizedJob | NormalizedRedPagesEntry
		> = [];
		const errors: NormalizeResult['errors'] = [];

		items.forEach((item, index) => {
			try {
				if (coil === 'events') records.push(normalizeEvent(item, config));
				else if (coil === 'funding') records.push(normalizeFunding(item, config));
				else if (coil === 'jobs') records.push(normalizeListedJob(item.fields, config));
				else if (coil === 'red_pages') records.push(normalizeRedPages(item));
				else throw new Error(`HTML adapter does not support ${coil}`);
			} catch (error) {
				errors.push({
					itemIndex: index,
					message: error instanceof Error ? error.message : 'Normalization failed',
					field: null,
					rawValue: item.fields
				});
			}
		});

		return { success: errors.length === 0, records, errors };
	},

	validateConfig(config, source): ConfigValidationResult {
		const errors: string[] = [];
		const warnings: string[] = [];
		try {
			new URL(selectSourceUrl(source as SourceRecord, config));
		} catch {
			errors.push('HTML selector sources require a valid source URL.');
		}
		const htmlConfig = config as HtmlSelectorConfig;
		if (!htmlConfig.itemSelector) {
			warnings.push('No item selector configured; generic HTML fallback will be used.');
		}
		if (!htmlConfig.fieldRules || Object.keys(htmlConfig.fieldRules).length === 0) {
			warnings.push('No field rules configured; generic field extraction fallback will be used.');
		}
		for (const [field, rule] of Object.entries(htmlConfig.fieldRules ?? {})) {
			if (rule.pattern === undefined) continue;
			try {
				new RegExp(rule.pattern, 'iu');
			} catch {
				errors.push(`Invalid field pattern for ${field}.`);
			}
		}
		const nextPages = htmlConfig.pagination?.url_template;
		if (htmlConfig.pagination && !(nextPages?.includes('{page}') && URL.canParse(nextPages)))
			errors.push('Paging needs a full web address with {page} in it.');
		return { valid: errors.length === 0, errors, warnings };
	}
};

/** The items on one page, with any values the page keeps in its own data script. */
function extractPageItems(html: string, config: HtmlSelectorConfig): ParsedItem[] {
	const start = html.trimStart();
	const root = start.replace(/^(?:(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->)\s*)+/, '');
	const isFeed =
		/^(?:<\?xml\b|<rss\b)/i.test(start) && !/^(?:<!doctype\s+html\b|<html\b)/i.test(root);
	const $ = load(
		isFeed
			? html
					.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, text: string) =>
						text
							.replace(/&(?!(?:#\d+|#x[\da-f]+|[a-z]+);)/gi, '&amp;')
							.replaceAll('<', '&lt;')
							.replaceAll('>', '&gt;')
					)
					.replace(/<link(?=[\s/])([^<>]*?)\/>/gi, '<kb-feed-link$1></kb-feed-link>')
					.replace(/<(\/?)link(?=[\s/>])/gi, '<$1kb-feed-link')
			: html
	);
	// The HTML parser treats link as a void element. Feed links can carry text.
	if (isFeed)
		$('kb-feed-link').each((_, element) => {
			element.name = 'link';
		});
	// Relative links belong to the page that was fetched (see selectSourceUrl).
	const baseUrl =
		config.baseUrl ??
		(readString(config.fetchUrl) || config.__fetchUrl || config.__sourceUrl || '');
	const items = $(config.itemSelector || 'article, .post, .event, .job, .listing, .card, li')
		.toArray()
		.map((element) => extractItem($, element, { ...config, baseUrl }));

	const data = config.pageData;
	if (data) {
		const rows = readPageData($, data);
		items.forEach((item, index) => {
			// The rows follow the order on the page. The title proves each pair.
			const row = rows.length === items.length ? rows[index] : null;
			const title = cleanText(readString(extractPath(row, 'title')));
			if (!title || title !== cleanText(readString(item.fields.title))) return;
			for (const [field, path] of Object.entries(data.fields)) {
				item.fields[field] = extractPath(row, path) ?? item.fields[field];
			}
		});
	}
	return items.filter(
		(entry) => entry.sourceItemId || entry.sourceItemUrl || readString(entry.fields.title)
	);
}

function readPageData($: CheerioAPI, data: NonNullable<HtmlSelectorConfig['pageData']>) {
	try {
		const rows = extractPath(JSON.parse($(data.selector).first().text()), data.items_path);
		return Array.isArray(rows) ? rows : [];
	} catch {
		return [];
	}
}

function itemKey(item: ParsedItem) {
	return item.sourceItemId ?? item.sourceItemUrl ?? readString(item.fields.title) ?? '';
}

function extractItem($: CheerioAPI, element: HtmlNode, config: HtmlSelectorConfig): ParsedItem {
	const root = $(element);
	if (config.fieldRules && Object.keys(config.fieldRules).length > 0) {
		const fields: Record<string, unknown> = {};
		for (const [key, rule] of Object.entries(config.fieldRules)) {
			const target =
				rule.selector === ':scope' || rule.selector === 'self'
					? root
					: root.find(rule.selector).first();
			const value = extractRuleValue(target, rule);
			// Markup indents its text, which a pattern's ^ and $ would otherwise have to allow for.
			const raw =
				rule.pattern && value !== null
					? (value.trim().match(new RegExp(rule.pattern, 'iu'))?.[1] ?? null)
					: value;
			const prefixed = rule.prefix && raw ? rule.prefix + raw : raw;
			fields[key] = applyTransform(prefixed, rule.transform);
			// Keep words such as "Ongoing" that are not a date.
			if (key === 'deadline' && typeof raw === 'string') {
				const textField = rule.transform === 'find_date' ? 'deadline_prose' : 'deadline_text';
				fields[textField] = raw.trim();
			}
		}
		// Pages often link items with relative hrefs; resolve them so stored links work.
		for (const key of ['url', 'link', 'funder_url', 'application_url']) {
			const value = readString(fields[key]);
			if (value) fields[key] = absoluteUrl(value, config.baseUrl ?? '');
		}
		const sourceItemUrl = normalizeUrl(readString(fields.url) ?? readString(fields.link));
		return {
			fields,
			sourceItemId: readString(fields.id) ?? sourceItemUrl,
			sourceItemUrl
		};
	}

	const title =
		cleanText(root.find('h1, h2, h3, h4, .title, .entry-title, .post-title').first().text()) ??
		cleanText(root.find('a').first().text());
	const url = normalizeUrl(
		absoluteUrl(root.find('a[href]').first().attr('href') || '', config.baseUrl ?? '')
	);
	const description =
		cleanText(root.find('.summary, .excerpt, .description, p').first().html()) ??
		cleanText(root.find('p').first().text());
	const dateText =
		cleanText(root.find('time').first().attr('datetime')) ??
		cleanText(root.find('time').first().text()) ??
		cleanText(root.find('.date, .posted-on, .event-date').first().text());
	const location =
		cleanText(root.find('.location, .event-location, .venue, .address').first().text()) ?? null;

	return {
		fields: {
			title,
			url,
			description,
			date: dateText,
			location,
			category: cleanText(root.find('.category, .tag, .event-type').first().text())
		},
		sourceItemId: url ?? title,
		sourceItemUrl: url
	};
}

function extractRuleValue(target: ExtractTarget, rule: FieldRule) {
	switch (rule.extract) {
		case 'href':
			return target.attr('href') ?? null;
		case 'src':
			return target.attr('src') ?? null;
		case 'attribute':
			return rule.attribute ? (target.attr(rule.attribute) ?? null) : null;
		case 'html':
			return target.html() ?? null;
		case 'text':
		default:
			return target.text();
	}
}

function applyTransform(value: unknown, transform: FieldRule['transform']) {
	if (typeof value !== 'string') return value;
	switch (transform) {
		case 'lowercase':
			return value.toLowerCase().trim();
		case 'find_date':
			return findDate(value);
		case 'parse_date':
			return parseDateField(value);
		case 'strip_html':
			return cleanText(value);
		case 'state_from_url':
			return stateCode(value.match(/\/([a-z]{2})-[^/]*\/?$/i)?.[1]);
		case 'trim':
		default:
			return value.trim();
	}
}

function normalizeEvent(item: ParsedItem, config?: AdapterConfig): NormalizedEvent {
	const title = readString(item.fields.title) ?? 'Untitled event';
	const date = parseDateDetail(item.fields.date);
	const startDate = requireEventDate(date?.iso ?? null, config);
	const end = parseDateDetail(item.fields.end_date);
	const endDate = end && end.iso >= startDate ? end.iso : null;
	const location = readString(item.fields.location);
	return {
		coil: 'events',
		title,
		description: cleanText(readString(item.fields.description)),
		url: normalizeUrl(readString(item.fields.url)),
		organization_name: null,
		organization_id: null,
		tags: splitTags(item.fields.category),
		region: null,
		image_url: null,
		start_date: startDate,
		end_date: endDate,
		start_time: startDate || null,
		end_time: endDate,
		is_all_day: Boolean(date?.dateOnly),
		timezone: null,
		location_name: readString(item.fields.location_name) ?? location,
		location_address: location,
		location_city: null,
		location_state: stateCode(readString(item.fields.location_state)),
		location_zip: null,
		// A missing location is unknown, not online.
		is_virtual: false,
		virtual_url: null,
		is_recurring: false,
		recurrence_rule: null,
		event_type: splitTags(item.fields.category)[0] ?? null,
		registration_url: null,
		cost: null
	};
}

const FUNDING_TYPES = ['grant', 'fellowship', 'scholarship', 'loan', 'award', 'other'] as const;

/**
 * A grant, unless the source has a `funding_type` rule: then the type the page states, or none.
 */
function fundingType(item: ParsedItem, config?: AdapterConfig): NormalizedFunding['funding_type'] {
	if (!(config as HtmlSelectorConfig | undefined)?.fieldRules?.funding_type) return 'grant';
	const stated = readString(item.fields.funding_type)?.toLowerCase().replace(/s$/, '');
	return FUNDING_TYPES.find((type) => type === stated) ?? null;
}

function normalizeFunding(item: ParsedItem, config?: AdapterConfig): NormalizedFunding {
	const status = readString(item.fields.status)?.toLowerCase();
	const closed = status === 'closed' || status === 'deadline passed';
	const declaredRolling = !closed && statesRolling([status]);
	const deadline = declaredRolling ? null : parseDateLike(item.fields.deadline ?? item.fields.date);
	// "Last deadline: May 2022" with no date to come says applications have closed.
	const lastDeadline = status?.match(/^(?:last|most recent) deadline:?\s*(.+)$/)?.[1];
	const lapsed = deadline === null && isDeadlinePast(findLastDay(lastDeadline ?? ''));
	const isRolling =
		!closed &&
		!lapsed &&
		(declaredRolling ||
			(deadline === null &&
				statesRolling(
					[item.fields.deadline_text ?? item.fields.deadline, ...splitTags(item.fields.category)],
					[item.fields.title, item.fields.description, item.fields.rolling],
					item.fields.deadline_prose
				)));
	const funder = cleanText(readString(item.fields.funder));
	const url = normalizeUrl(readString(item.fields.url));
	return {
		coil: 'funding',
		title: readString(item.fields.title) ?? 'Untitled funding',
		description: cleanText(readString(item.fields.description)),
		url,
		organization_name: funder,
		organization_id: null,
		tags: splitTags(item.fields.category),
		region: null,
		image_url: null,
		funding_type: fundingType(item, config),
		amount_min: null,
		amount_max: null,
		amount_description: null,
		deadline,
		is_rolling: isRolling,
		eligibility: null,
		funder_name: funder,
		funder_url: normalizeUrl(readString(item.fields.funder_url)),
		application_url: normalizeUrl(readString(item.fields.application_url)) ?? url,
		opportunity_number: item.sourceItemId,
		cfda_number: null,
		status: closed || lapsed || isDeadlinePast(deadline) ? 'closed' : 'open'
	};
}

function normalizeRedPages(item: ParsedItem): NormalizedRedPagesEntry {
	// Directory rules may supply a city and state separately from a street address.
	const { location_city: city, location_state: state } = jobLocation(item.fields.city_state);
	return {
		coil: 'red_pages',
		title: readString(item.fields.title) ?? 'Untitled listing',
		description: cleanText(readString(item.fields.description)),
		url: normalizeUrl(readString(item.fields.url)),
		organization_name: null,
		organization_id: null,
		tags: splitTags(item.fields.category),
		region: null,
		image_url: null,
		organization_type: 'other',
		address: readString(item.fields.location),
		city: city?.includes(',') ? null : city,
		state,
		zip: null,
		phone: null,
		email: null,
		website: normalizeUrl(readString(item.fields.url)),
		service_area: null,
		tribal_affiliation: null,
		year_established: null
	};
}

function readString(value: unknown): string | null {
	return typeof value === 'string' && value.trim() ? value.trim() : null;
}
