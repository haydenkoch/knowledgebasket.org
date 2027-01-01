import { createHash, randomUUID } from 'node:crypto';
import { load } from 'cheerio';
import { SITE_TIME_ZONE, zonedTime } from '$lib/utils/deadline';
import { stripHtml } from '$lib/utils/format';
import { fetchSafeOutboundResource, readBodyWithLimit } from '$lib/server/url-safety';
import type {
	AdapterConfig,
	FetchErrorCategory,
	FetchResult,
	FetchStatus,
	SourceRecord,
	NormalizedJob,
	NormalizedRecord
} from './types';

export const INGESTION_USER_AGENT = 'KnowledgeBasket-SourceOps/1.0 (+https://knowledgebasket.org)';
const DEFAULT_TIMEOUT_MS = 20000;
const MAX_FETCH_BYTES = 25 * 1024 * 1024;

type RequestOptions = {
	method?: 'GET' | 'POST';
	headers?: Record<string, string>;
	query?: Record<string, string | number | boolean | null | undefined>;
	body?: string;
	accept?: string;
	timeoutMs?: number;
	/** Keep ZIP-based downloads (XLSX) as a byte-for-byte latin1 string instead of decoding UTF-8. */
	binary?: boolean;
};

export function randomRunId() {
	return randomUUID();
}

export function buildFetchUrl(
	baseUrl: string,
	query?: Record<string, string | number | boolean | null | undefined>
) {
	const url = new URL(baseUrl);
	for (const [key, value] of Object.entries(query ?? {})) {
		if (value === null || value === undefined || value === '') continue;
		url.searchParams.set(key, String(value));
	}
	return url.toString();
}

// The Crawl-delay each site asks for in its robots.txt.
const CRAWL_DELAY_MS: Record<string, number> = {
	'elk-valley.com': 10_000,
	'indianhealthcenter.org': 30_000,
	'nafoa.org': 20_000,
	'www.toiyabe.us': 10_000
};
const nextRequestAt = new Map<string, number>();

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Several sources can read one host in the same pass, so its delay is kept here, not per source. */
export async function waitForCrawlDelay(url: string) {
	const host = URL.parse(url)?.host ?? '';
	const delay = Object.hasOwn(CRAWL_DELAY_MS, host) ? CRAWL_DELAY_MS[host] : 0;
	if (!delay) return;
	const now = Date.now();
	const start = Math.max(now, nextRequestAt.get(host) ?? 0);
	nextRequestAt.set(host, start + delay);
	if (start > now) await pause(start - now);
}

export async function fetchText(url: string, options?: RequestOptions): Promise<FetchResult> {
	await waitForCrawlDelay(url);
	const startedAt = Date.now();
	try {
		// Rejects private, loopback and link-local hosts on the first URL and every redirect.
		const response = await fetchSafeOutboundResource(fetch, buildFetchUrl(url, options?.query), {
			method: options?.method ?? 'GET',
			headers: {
				'User-Agent': INGESTION_USER_AGENT,
				Accept: options?.accept ?? 'text/plain, text/html, application/json;q=0.9, */*;q=0.8',
				...(options?.headers ?? {})
			},
			body: options?.body,
			signal: AbortSignal.timeout(options?.timeoutMs ?? DEFAULT_TIMEOUT_MS)
		});

		const bytes = await readBodyWithLimit(response, MAX_FETCH_BYTES);
		const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
		const rawContent =
			options?.binary && isZip ? bytes.toString('latin1') : new TextDecoder().decode(bytes);
		const responseTimeMs = Date.now() - startedAt;
		const headers = Object.fromEntries(response.headers.entries());
		const success = response.ok;

		return {
			success,
			status: success ? 'success' : mapHttpStatusToFetchStatus(response.status),
			httpStatusCode: response.status,
			responseTimeMs,
			rawContent: success ? rawContent : null,
			contentHash: success ? sha256(rawContent) : null,
			contentSizeBytes: bytes.byteLength,
			errorMessage: success ? null : `HTTP ${response.status} while fetching ${url}`,
			errorCategory: success ? null : mapHttpStatusToErrorCategory(response.status),
			headers
		};
	} catch (error) {
		const isTimeout = error instanceof DOMException && error.name === 'TimeoutError';
		return {
			success: false,
			status: isTimeout ? 'timeout' : 'failure',
			httpStatusCode: null,
			responseTimeMs: Date.now() - startedAt,
			rawContent: null,
			contentHash: null,
			contentSizeBytes: 0,
			errorMessage: error instanceof Error ? error.message : 'Unknown fetch error',
			errorCategory: isTimeout ? 'timeout' : 'network',
			headers: {}
		};
	}
}

export async function fetchJson<T = unknown>(
	url: string,
	options?: RequestOptions
): Promise<{ fetchResult: FetchResult; data: T | null }> {
	const fetchResult = await fetchText(url, {
		...options,
		accept: options?.accept ?? 'application/json, text/plain;q=0.8, */*;q=0.5'
	});
	if (!fetchResult.success || !fetchResult.rawContent) {
		return { fetchResult, data: null };
	}

	try {
		return {
			fetchResult,
			data: JSON.parse(fetchResult.rawContent) as T
		};
	} catch (error) {
		return {
			fetchResult: {
				...fetchResult,
				success: false,
				status: 'failure',
				errorCategory: 'parse',
				errorMessage: error instanceof Error ? error.message : 'Invalid JSON response',
				rawContent: null,
				contentHash: null
			},
			data: null
		};
	}
}

export function extractPath(data: unknown, path: string | null | undefined): unknown {
	if (!path) return data;
	const segments = path
		.replace(/\[(\d+)\]/g, '.$1')
		.split('.')
		.map((segment) => segment.trim())
		.filter(Boolean);

	let current: unknown = data;
	for (const segment of segments) {
		if (current === null || current === undefined) return undefined;
		if (Array.isArray(current)) {
			const index = Number(segment);
			if (!Number.isInteger(index)) return undefined;
			current = current[index];
			continue;
		}
		if (typeof current !== 'object') return undefined;
		current = (current as Record<string, unknown>)[segment];
	}
	return current;
}

/**
 * The only server secrets a source's adapter config may name as `ENV:<NAME>`, each bound to the
 * one https origin and the one header it may be sent in. Moderators edit adapter config, so any
 * other name, header or destination is refused rather than sent.
 */
const ADAPTER_CREDENTIALS: Record<string, { origin: string; header: string }> = {
	USAJOBS_API_KEY: { origin: 'https://data.usajobs.gov', header: 'Authorization-Key' },
	USAJOBS_USER_AGENT: { origin: 'https://data.usajobs.gov', header: 'User-Agent' }
};

/** Throws when a header names an `ENV:` credential that may not be sent that way to targetUrl. */
export function resolveAdapterHeaders(
	headers: Record<string, unknown> | undefined,
	targetUrl: string
): Record<string, string> {
	const resolved: Record<string, string> = {};
	for (const [key, value] of Object.entries(headers ?? {})) {
		if (typeof value !== 'string') continue;
		const envMatch = value.match(/^ENV:(.+)$/);
		if (envMatch) {
			const name = envMatch[1].trim();
			const binding = Object.hasOwn(ADAPTER_CREDENTIALS, name) ? ADAPTER_CREDENTIALS[name] : null;
			if (!binding) {
				throw new Error(
					`Header ${key} names ENV:${name}, which is not an approved source credential.`
				);
			}
			if (key.toLowerCase() !== binding.header.toLowerCase()) {
				throw new Error(`ENV:${name} may be sent only in the ${binding.header} header.`);
			}
			let origin: string | null = null;
			try {
				origin = new URL(targetUrl).origin;
			} catch {
				// An unparseable URL is refused below.
			}
			if (origin !== binding.origin) {
				throw new Error(`ENV:${name} may only be sent to ${binding.origin}.`);
			}
			const envValue = process.env[name];
			if (envValue) resolved[key] = envValue;
			continue;
		}
		if (value.trim()) resolved[key] = value.trim();
	}
	return resolved;
}

export function httpUrl(value: string | null): string | null {
	return value && /^https?:\/\/\S+$/i.test(value) && URL.canParse(value) ? value : null;
}

export function absoluteUrl(candidate: string | null | undefined, baseUrl: string) {
	if (!candidate?.trim()) return null;
	try {
		return new URL(candidate.trim(), baseUrl).toString();
	} catch {
		return candidate.trim();
	}
}

export function cleanText(value: string | null | undefined) {
	if (!value) return null;
	const normalized = stripHtml(
		value.replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
	)
		.replace(/\uFEFF/g, '')
		.trim();
	return normalized || null;
}

const US_STATES: Record<string, string> = Object.fromEntries(
	(
		'AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|' +
		'DE Delaware|DC District of Columbia|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|' +
		'IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|' +
		'MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|' +
		'NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|' +
		'NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|' +
		'RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|' +
		'VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming'
	)
		.split('|')
		.map((entry) => [entry.slice(3).toLowerCase(), entry.slice(0, 2)])
);

/** "CA" or "California" as "CA"; null for anything else. */
export function stateCode(value: string | null | undefined): string | null {
	const text = value?.trim() ?? '';
	if (/^[a-z]{2}$/i.test(text) && Object.values(US_STATES).includes(text.toUpperCase()))
		return text.toUpperCase();
	return Object.hasOwn(US_STATES, text.toLowerCase()) ? US_STATES[text.toLowerCase()] : null;
}

const STATE_NAME = new RegExp(
	`\\bWashington,? D\\.?C\\b|\\b(?:${Object.keys(US_STATES)
		.sort((left, right) => right.length - left.length)
		.join('|')})\\b`,
	'gi'
);
// A code counts only where a state would be written, so that "IN PERSON" is not Indiana.
const STATE_CODE =
	/(?<=(?:^|[,(/–-]|\b(?:in|or|and)\s)\s*)[A-Z]{2}(?=\s*(?:$|[,;.)/])|\s+(?:[-–]|\d{5}|\p{Ll}))/gu;

/** The one state a sentence names, or null when it names none, several or one to rule out. */
function statedState(text: string): string | null {
	if (/\b(?:not|except|excluding|outside)\b/i.test(text)) return null;
	const names = [...text.matchAll(STATE_NAME)]
		// "Kansas City" is not Kansas.
		.filter((match) => !/^\s+\p{Lu}/u.test(text.slice(match.index + match[0].length)))
		.map(([name]) => (/^washington\W+d/i.test(name) ? 'DC' : stateCode(name)));
	const codes = [...text.matchAll(STATE_CODE)].map(([code]) => stateCode(code));
	const states = new Set([...names, ...codes].filter(Boolean));
	return states.size === 1 ? [...states][0]! : null;
}

const NOT_A_PLACE =
	/[;:!?@$%]|\d|\b(?:remote(?:ly)?|hybrid|on-?site|in-person|tele(?:work|commute)|office|must|days?\s+(?:a|per)|weeks?|work(?:ing|place)?|travel|required|candidates?|applicants?|positions?|various|multiple|locations?|statewide|nationwide|anywhere|flexible|hours|schedule|within|based|located|reside(?:nts?|nce)?|eligible|available|negotiable|see|description|determined|tbd|n\/a)\b/i;
const NAME_WORD =
	/^(?:[("'‘’ʻʼ]*\p{Lu}|[('‘’ʻʼ]*(?:of|the|and|or|de|la|del|los|las|du|des|on|by|in|at|near|area|region|county|d['’]\p{Lu}.*)[),.]*$|[&/–-]+$)/u;

/** "Cloquet" or "Longmont, CO or Albuquerque", not a sentence about where the work is done. */
function looksLikePlace(text: string): boolean {
	const plain = text
		.replace(/^\d{1,2}(?= \p{L})/u, '')
		.replace(/\b([A-Z]{2}) \d{5}(?:-\d{4})?\b/g, '$1');
	if (plain.length > 80 || NOT_A_PLACE.test(plain)) return false;
	const words = plain.trim().split(/\s+/);
	return (
		words.every((word) => NAME_WORD.test(word)) || (words.length <= 3 && !/\p{Lu}/u.test(plain))
	);
}

/**
 * Splits a job's location as the source writes it ("Cloquet, MN 55720", "Arizona") into the city and
 * state a listing stores. A sentence gives no city, only the state it clearly names.
 */
export function jobLocation(value: unknown, defaultState?: unknown) {
	const text = typeof value === 'string' ? cleanText(value) : null;
	const fallback = typeof defaultState === 'string' ? stateCode(defaultState) : null;
	const [, before, last] = (text ?? '')
		.replace(/\s+\d{5}(-\d{4})?$/, '')
		.match(/^(?:(.*),)?\s*([^,]+)$/) ?? [null, undefined, ''];
	const listed = stateCode(last);
	const place = listed ? (before?.trim() ?? null) : text;
	// The town in "100 Main Street, Loleta" is the last part.
	const town =
		place && /^\d+\s.*,/.test(place) ? place.slice(place.lastIndexOf(',') + 1).trim() : '';
	const city =
		[place, town].find((name) => name && (remoteWithoutPlace(name) || looksLikePlace(name))) ??
		null;
	const state = listed ?? (city ? null : statedState(text ?? ''));
	return {
		location_city: city,
		location_state: state ?? fallback,
		is_remote: /^remote\b/i.test(text ?? '')
	};
}

export function remoteWithoutPlace(city: string | null): boolean {
	return !city || /^(?:(?:fully|100%)\s+)?remote(?:\s+(?:only|work))?[.!]?$/i.test(city);
}

// A word for a building or a business. "Reno" in "Grand Sierra Resort – Reno" is the town.
const VENUE = /\b(?:building|casino|clinic|hospital|hotel|resort)\b/i;
const VENUE_THEN_TOWN =
	/\b(?:building|casino|center|centre|clinic|hospital|hotel|resort)\b.*(?:,|\s[-–—]\s)\s*([^,–—-]+)$/i;
const ROOM = /\b(?:room|floor|suite|wing|annex|office)\b/i;
// Before a state's name, these belong to the town's name: "Fort Washington", "West Virginia".
const PART_OF_NAME =
	/(?:^|\s)(?:north|south|east|west|northern|southern|eastern|western|central|upper|lower|greater|rural|coastal|little|old|new|port|fort|ft\.?|mount|mt\.?|lake|saint|st\.?|of|the|and|in|at|on|state)$/i;

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

// Names that are not one town when a state follows them after a comma.
const NOT_ONE_TOWN =
	/\s(?:and|&|[-–—])\s|[/|]|\b(?:area|region)$|\b(?:community|cultural|conference|convention|health|tribal|wellness) (?:center|centre)\b/i;

/** The one town in a name, without a venue around it; null when it is not one town. */
function singleTown(name: string): string | null {
	// "Truth or Consequences" is one town.
	if (/(?<!\btruth) or /i.test(name)) return null;
	let city: string | null = name;
	if (VENUE.test(city) || VENUE_THEN_TOWN.test(city)) {
		const town: string = city.match(VENUE_THEN_TOWN)?.[1]?.trim() ?? '';
		city = town && !VENUE.test(town) && !ROOM.test(town) && looksLikePlace(town) ? town : null;
	}
	return !city ||
		city.includes(',') ||
		remoteWithoutPlace(city) ||
		/\ball areas\b|\bcounty$|^(?:united states(?: of america)?|usa?)$/i.test(city)
		? null
		: city;
}

/** The one town a city field holds, with its state. The city is null when it is not one town. */
function townAndState(written: string, state: string | null) {
	const text = oneLine(written).replace(/,\s*(?:usa?|united states(?: of america)?)$/i, '');
	if (
		/^(?:washington,? )?d\.?c\.?(?: \d{5}(?:-\d{4})?)?$/i.test(text) &&
		(!state || state === 'DC')
	)
		return { city: 'Washington', state: 'DC' };
	// "Sacramento, California 95814": the state the text ends in, and what comes before it.
	const [, before, last] = text.match(/^(.*),\s*([^,]+?)(?:\s+\d{5}(?:-\d{4})?)?$/) ?? [];
	const listed = stateCode(last);
	const named = listed ? before.trim() : text;
	const city = singleTown(named);

	if (listed) {
		if (
			city &&
			(!state || stateCode(state) === listed) &&
			looksLikePlace(city) &&
			!ROOM.test(city) &&
			!NOT_ONE_TOWN.test(city)
		)
			return { city, state: listed };
	} else if (city) {
		const [, town, name] =
			city.match(new RegExp(`^(.*\\S) (${Object.keys(US_STATES).join('|')})$`, 'i')) ?? [];
		const code = stateCode(name);
		return town && code && (!state || state === code) && !PART_OF_NAME.test(town)
			? { city: town, state: code }
			: { city, state };
	}
	// Two places may be in two states, and then neither state is the listing's.
	if (state && /(?<!\btruth) or /i.test(named))
		return { city: null, state: statedState(`${text}, ${state}`) };
	return { city: null, state: state ?? (listed && statedState(text)) };
}

/**
 * Tidies the places a source wrote: line breaks become spaces, a "City, ST" written twice is read
 * once, and a city field is left with one town or nothing.
 */
export function tidyPlaces(record: NormalizedRecord): NormalizedRecord {
	const result = { ...record };
	const text = (field: string) => {
		const value: unknown = Reflect.get(result, field);
		return typeof value === 'string' ? value : null;
	};
	let changed = false;
	const set = (field: string, value: string | boolean | null) => {
		if (Reflect.get(result, field) === value) return;
		Reflect.set(result, field, value);
		changed = true;
	};
	for (const field of ['location_name', 'location_address', 'address']) {
		const value = text(field);
		if (value !== null) set(field, oneLine(value).replace(/^(.+?, [A-Z]{2}), \1$/, '$1') || null);
	}
	const [cityField, stateField] =
		record.coil === 'red_pages' ? ['city', 'state'] : ['location_city', 'location_state'];
	const written = text(cityField);
	if (written !== null) {
		const { city, state } = townAndState(written, text(stateField));
		set(cityField, city);
		set(stateField, state);
		if (
			record.coil === 'jobs' &&
			!record.is_hybrid &&
			/^(?:(?:fully|100%) )?remote\b/i.test(written)
		)
			set('is_remote', true);
	}
	return changed ? result : record;
}

export function splitTags(value: unknown): string[] {
	if (Array.isArray(value)) {
		return value
			.filter((entry): entry is string => typeof entry === 'string')
			.map((entry) => entry.trim())
			.filter(Boolean);
	}
	if (typeof value === 'string') {
		return value
			.split(/[|,]/)
			.map((entry) => entry.trim())
			.filter(Boolean);
	}
	return [];
}

// A time followed by Z or a numeric offset, or a zone name JavaScript understands.
const EXPLICIT_ZONE =
	/(?:\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[ap]\.?m\.?)?\s*(?:Z|[+-]\d{2}:?\d{2})|\b(?:GMT|UTC?|[ECMP][SD]T))$/i;
const WRITTEN_YEAR = /\d{4}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2}\b|'\d{2}\b/;
const HAS_TIME = /\d{1,2}:\d{2}|\d\s*[ap]\.?m\b|\dT\d{2}/i;

/**
 * Rewrites the spellings JavaScript cannot read: "5th", "at 7:00 PM", "7pm",
 * "7:00pm", "p.m." and a trailing "PT", which is the site's own zone.
 */
function plainDateText(text: string) {
	return text
		.replace(/(\d)(?:st|nd|rd|th)\b/gi, '$1')
		.replace(/\b([ap])\.m\.?/gi, '$1m')
		.replace(/,?\s+(?:at|@|\|)\s+(?=\d)/gi, ' ')
		.replace(/(\d),\s+(?=\d{1,2}(?::\d{2})?\s*[ap]m\b)/gi, '$1 ')
		.replace(/(?<![:\d])(\d{1,2})\s*([ap]m)\b/gi, '$1:00 $2')
		.replace(/(:\d{2})([ap]m)\b/gi, '$1 $2')
		.replace(/\s+(?:PT|Pacific(?:\s+Time)?)$/i, '');
}

const MONTH_NAMES = [
	'january',
	'february',
	'march',
	'april',
	'may',
	'june',
	'july',
	'august',
	'september',
	'october',
	'november',
	'december'
];

function monthIndex(name: string): number {
	const lower = name.toLowerCase();
	const month = lower === 'sept' ? 'sep' : lower;
	return MONTH_NAMES.findIndex((full) => full === month || full.slice(0, 3) === month);
}

function calendarDay(year: number, month: number, day: number): string | null {
	const date = new Date(0);
	date.setUTCFullYear(year, month, day);
	return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day
		? date.toISOString().slice(0, 10)
		: null;
}

/**
 * A range is read from its start. Left alone, JavaScript takes the "-7" in
 * "Jan 5-7, 2027" for the year 2007 and cannot read "7:00 PM - 9:00 PM" at all.
 */
function startOfRange(text: string) {
	return text
		.replace(
			/\b([a-z]{3,9})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?\s*[-–—]\s*([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/i,
			(
				range,
				startName: string,
				firstDay: string,
				firstYear: string | undefined,
				endName: string,
				lastDay: string,
				lastYear: string
			) => {
				const startMonth = monthIndex(startName);
				const endMonth = monthIndex(endName);
				const endYear = Number(lastYear);
				const startYear = firstYear ? Number(firstYear) : endYear - Number(endMonth < startMonth);
				const start = calendarDay(startYear, startMonth, Number(firstDay));
				const end = calendarDay(endYear, endMonth, Number(lastDay));
				return start && end && start <= end ? start : range;
			}
		)
		.replace(/([a-z]{3,9}\.?\s+\d{1,2})\s*[-–—]\s*\d{1,2}(?=\s*,|\s+\d{4}|$)/i, '$1')
		.replace(
			/(\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)\s*(?:[-–—]|to)\s*\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?/i,
			'$1'
		);
}

/**
 * Reads a source date the same way on every host. JavaScript reads text with
 * no zone in the process's own zone (UTC on Workers, Pacific on a laptop), so:
 * - a day with no time becomes that calendar day at UTC midnight (`dateOnly`);
 * - a time with no zone is a wall-clock time in the site's zone;
 * - a time with a zone is that instant.
 */
export function parseDateDetail(value: unknown): { iso: string; dateOnly: boolean } | null {
	if (value instanceof Date) {
		return Number.isNaN(value.getTime()) ? null : { iso: value.toISOString(), dateOnly: false };
	}
	// A JSON API may give seconds or milliseconds since 1970. Anything smaller
	// than a 2001 timestamp is a year or a count, not a date.
	if (typeof value === 'number' && Number.isFinite(value) && value >= 1e9) {
		return parseDateDetail(new Date(value < 1e11 ? value * 1000 : value));
	}
	if (typeof value !== 'string') return null;
	const trimmed = startOfRange(plainDateText(value.trim()));
	if (!trimmed) return null;
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return null;
	// JavaScript fills in 2001 when the text names no year. A listing that says
	// "January 5" means the nearest such day.
	if (parsed.getFullYear() === 2001 && !WRITTEN_YEAR.test(trimmed)) {
		const now = Date.now();
		const thisYear = new Date(now).getFullYear();
		const inYear = (year: number) => new Date(parsed).setFullYear(year);
		const distance = (year: number) => Math.abs(inYear(year) - now);
		const nearest = [thisYear - 1, thisYear, thisYear + 1].sort(
			(left, right) => distance(left) - distance(right)
		)[0]!;
		parsed.setFullYear(nearest);
	}
	// JavaScript reads YYYY-MM-DD as UTC midnight already.
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return { iso: parsed.toISOString(), dateOnly: true };
	if (EXPLICIT_ZONE.test(trimmed)) return { iso: parsed.toISOString(), dateOnly: false };
	// The local parts are the wall clock as written.
	const [year, month, day] = [parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate()];
	if (!HAS_TIME.test(trimmed)) {
		return { iso: new Date(Date.UTC(year, month - 1, day)).toISOString(), dateOnly: true };
	}
	const instant =
		zonedTime(year, month, day, parsed.getHours(), SITE_TIME_ZONE).getTime() +
		parsed.getMinutes() * 60_000 +
		parsed.getSeconds() * 1000;
	return { iso: new Date(instant).toISOString(), dateOnly: false };
}

export function parseDateLike(value: unknown): string | null {
	return parseDateDetail(value)?.iso ?? null;
}

/** As parseDateLike, but a day with no time stays YYYY-MM-DD so a later read still knows that. */
export function parseDateField(value: unknown): string | null {
	const detail = parseDateDetail(value);
	return detail && (detail.dateOnly ? detail.iso.slice(0, 10) : detail.iso);
}

export function findDate(value: string): string | null {
	const date = value.match(
		/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4})\b/i
	)?.[0];
	if (!date) return null;
	const [first, second, third] = date.split(/[-/.,\s]+/);
	if (date.includes('-')) return calendarDay(Number(first), Number(second) - 1, Number(third));
	const month = date.includes('/') ? Number(first) - 1 : monthIndex(first);
	return calendarDay(Number(third), month, Number(second));
}

/** The day "May 2, 2022" names, or the last day of "May 2022". */
export function findLastDay(value: string): string | null {
	const day = findDate(value);
	if (day) return day;
	const [, name, year] = value.match(/\b([a-z]{3,9})\.?,?\s+(\d{4})\b/i) ?? [];
	const month = name ? monthIndex(name) : -1;
	// Day 0 of the next month is the last day of this one.
	return month < 0
		? null
		: new Date(Date.UTC(Number(year), month + 1, 0)).toISOString().slice(0, 10);
}

export function parseNumberLike(value: unknown): number | null {
	if (typeof value === 'number' && Number.isFinite(value)) return value;
	if (typeof value !== 'string') return null;
	const normalized = value.replace(/[^\d.-]/g, '');
	if (!normalized) return null;
	const parsed = Number(normalized);
	if (!Number.isFinite(parsed)) return null;
	// "$10k" and "2.5 million" carry their size in a word right after the digits.
	const scale = /\d\s*(k|thousand)\b/i.test(value)
		? 1e3
		: /\d\s*(m|mm|million)\b/i.test(value)
			? 1e6
			: /\d\s*(b|billion)\b/i.test(value)
				? 1e9
				: 1;
	return parsed * scale;
}

export function inferFeedUrlFromHtml(html: string, baseUrl: string) {
	const $ = load(html);
	const preferred = $('link[rel="alternate"]')
		.toArray()
		.map((element) => ({
			type: ($(element).attr('type') || '').toLowerCase(),
			href: $(element).attr('href') || ''
		}))
		.find((entry) => entry.type.includes('rss') || entry.type.includes('atom'));

	if (preferred?.href) return absoluteUrl(preferred.href, baseUrl);

	const candidates = [
		...$('a[href*="/feed"], a[href$=".xml"], a[href*="rss"]')
			.toArray()
			.map((element) => $(element).attr('href'))
	].filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
	return candidates.length > 0 ? absoluteUrl(candidates[0], baseUrl) : null;
}

export function inferDownloadUrlFromHtml(
	html: string,
	baseUrl: string,
	patterns = [/\.csv($|\?)/i, /\.xlsx?($|\?)/i, /download/i, /export/i]
) {
	const $ = load(html);
	const candidates = $('a[href]')
		.toArray()
		.map((element) => ({
			href: $(element).attr('href') || '',
			text: cleanText($(element).text()) ?? ''
		}))
		.filter((entry) =>
			patterns.some((pattern) => pattern.test(entry.href) || pattern.test(entry.text))
		);

	return candidates.length > 0 ? absoluteUrl(candidates[0]?.href, baseUrl) : null;
}

export function selectSourceUrl(source: SourceRecord, config: AdapterConfig) {
	const configuredFetchUrl = typeof config.fetchUrl === 'string' ? config.fetchUrl.trim() : '';
	return configuredFetchUrl || source.fetchUrl || source.sourceUrl;
}

export function sha256(value: string) {
	return createHash('sha256').update(value).digest('hex');
}

export function mapHttpStatusToFetchStatus(status: number): FetchStatus {
	if (status === 408 || status === 504) return 'timeout';
	if (status >= 200 && status < 300) return 'success';
	return 'failure';
}

export function mapHttpStatusToErrorCategory(status: number): FetchErrorCategory {
	if (status === 401 || status === 403) return 'auth';
	if (status === 404) return 'not_found';
	if (status === 408 || status === 504) return 'timeout';
	if (status === 429) return 'rate_limit';
	if (status >= 500) return 'server_error';
	return 'unknown';
}

export const UNDATED_EVENT_MESSAGE = 'The source lists no date for this event';

/**
 * Rejects an event the source gave no date for: inventing one would publish it
 * on the wrong day. When detail-page enrichment is on, the date may still come
 * from the detail page, so the event is kept with an empty start_date and the
 * pipeline drops it after enrichment if none turned up.
 */
export function requireEventDate(startDate: string | null, config: AdapterConfig | undefined) {
	if (startDate) return startDate;
	const detail = config?.detailEnrichment as { enabled?: boolean } | null | undefined;
	if (detail?.enabled) return '';
	throw new Error(UNDATED_EVENT_MESSAGE);
}

const JOB_TYPES: Array<[NonNullable<NormalizedJob['job_type']>, string]> = [
	['internship', 'intern|internship'],
	['fellowship', 'fellow|fellowship'],
	['temporary', 'temp|temporary|seasonal'],
	['contract', 'contract|contractor'],
	['full_time', 'full[ -]?time|f/t'],
	['part_time', 'part[ -]?time|p/t']
];

/**
 * The job type the source states, or null. A label is the value of an employment
 * type field. A category counts only when it is a type and nothing else, since
 * one such as "Contract Management" names the work.
 */
export function statedJobType(
	label: unknown,
	categories: string[] = []
): NormalizedJob['job_type'] {
	const read = (texts: string[], wrap: (words: string) => string) =>
		JOB_TYPES.filter(([, words]) =>
			texts.some((text) => new RegExp(wrap(words), 'i').test(text.trim()))
		).map(([type]) => type);
	const labelled = typeof label === 'string' ? read([label], (words) => `\\b(?:${words})\\b`) : [];
	const found = labelled.length ? labelled : read(categories, (words) => `^(?:${words})$`);
	// "Temporary, full-time" is a temporary job. "Full or part time" is neither.
	const kinds = found.filter((type) => type !== 'full_time' && type !== 'part_time');
	if (kinds.length) return kinds.length === 1 ? kinds[0]! : null;
	const bothHours =
		typeof label === 'string' &&
		/\b(?:full|f\/t)\b/i.test(label) &&
		/\b(?:part|p\/t)\b/i.test(label);
	return found.length === 1 && !bothHours ? found[0]! : null;
}

const ROLLING_LABEL =
	/\b(?:rolling|ongoing|continuous(?:ly)?|continuing basis|year[- ]round|open until|no (?:application )?deadlines?)\b/i;
const ROLLING_PROSE =
	/\b(?:(?:rolling|ongoing|continuous|continuing) (?:basis|deadlines?|applications?|submissions?)|(?:applications?|proposals?|submissions?|requests?) (?:are |will be )?(?:accepted|reviewed|received) (?:continuously|on a rolling|on an ongoing)|(?:deadline|due date)s?\s*:\s*(?:rolling|ongoing|continuous|continuing basis)|open until (?:all )?(?:funds|funding)|no (?:application|proposal|submission) deadlines?|no deadlines? (?:to (?:apply|submit)|for (?:applications?|proposals?|submissions?))|(?:applications?|proposals?|submissions?) (?:have|has) no deadlines?)\b/i;
const NEGATED_ROLLING =
	/\b(?:not |never |no longer |no |non-|cannot |can't |won't )(?:be |being )?(?:(?:accepted|reviewed|received|considered|processed|submitted) (?:continuously|on (?:a|an) (?:rolling|ongoing|continuous|continuing))|(?:rolling|ongoing|continuous(?:ly)?|continuing basis|open until|no deadlines?)\b)(?: (?:basis|deadlines?|applications?|submissions?))?|\b(?:rolling|ongoing|continuous) (?:deadlines?|applications?|submissions?) (?:are|is|will be) (?:not|never|no longer)\b/gi;

/**
 * Whether the source says applications have no closing date. `labels` are its
 * deadline field and categories, where one word is enough. In a title or
 * description, "ongoing support" says nothing about applying, so it takes a phrase.
 * A deadline extracted from a sentence uses the same stricter reading.
 */
export function statesRolling(
	labels: unknown[],
	prose: unknown[] = [],
	deadlineProse?: unknown
): boolean {
	const has = (values: unknown[], pattern: RegExp) =>
		values.some(
			(value) =>
				typeof value === 'string' &&
				// Each clause is tested with its negated phrases cut out.
				value
					.split(/[.!?;\n]/)
					.some((clause) => pattern.test(clause.split(NEGATED_ROLLING).join('')))
		);
	return (
		has(labels, ROLLING_LABEL) ||
		has([...prose, deadlineProse], ROLLING_PROSE) ||
		has([deadlineProse], /\bongoing until (?:all )?funds (?:are )?(?:expended|exhausted)\b/i)
	);
}
