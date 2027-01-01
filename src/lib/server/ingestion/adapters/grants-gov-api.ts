import { load } from 'cheerio';
import { normalizeUrl } from '../dedupe';
import {
	cleanText,
	fetchJson,
	parseDateLike,
	parseNumberLike,
	selectSourceUrl,
	sha256,
	splitTags,
	statesRolling
} from '../shared';
import type {
	AdapterConfig,
	ConfigValidationResult,
	FetchResult,
	IngestionAdapter,
	NormalizeResult,
	NormalizedFunding,
	ParseResult,
	SourceRecord
} from '../types';

type GrantsGovConfig = AdapterConfig & {
	query_params?: Record<string, string>;
	items_path?: string;
	pagination?: {
		param_name: string;
		page_size: number;
		max_pages: number;
	};
	/** Agency codes, by prefix, that another source already covers. */
	exclude_agencies?: string[];
	/** Agency codes, by prefix, whose grants are kept only when the title names Native people. */
	native_title_agencies?: string[];
};

const DETAIL_URL = 'https://api.grants.gov/v1/api/fetchOpportunity';
const DETAIL_CONCURRENCY = 5;

const NATIVE_TITLE =
	/\b(?:tribes?|tribal|native[ -](?:americans?|hawaiians?|peoples?|communit(?:y|ies)|nations?)|american indians?|alaska natives?|indigenous|AI\/AN)\b/i;

export const grantsGovApiAdapter: IngestionAdapter = {
	adapterType: 'grants_gov_api',
	displayName: 'Grants.gov API',
	supportedCoils: ['funding'],

	async fetch(source): Promise<FetchResult> {
		const config = source.adapterConfig as GrantsGovConfig;
		const url = selectSourceUrl(source, config);
		const items: Record<string, unknown>[] = [];
		const pageSize = Number(config.pagination?.page_size ?? 25);
		const maxPages = Number(config.pagination?.max_pages ?? 5);
		const paramName = config.pagination?.param_name ?? 'startRecordNum';
		let lastFetch: FetchResult | null = null;

		for (let page = 0; page < maxPages; page += 1) {
			const body = {
				...(config.query_params ?? {}),
				[paramName]: page * pageSize,
				rows: pageSize
			};
			const { fetchResult, data } = await fetchJson<Record<string, unknown>>(url, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body)
			});
			lastFetch = fetchResult;
			if (!fetchResult.success || !data) return fetchResult;

			const pageItems = getPath(data, config.items_path ?? 'oppHits');
			const normalizedItems = Array.isArray(pageItems) ? pageItems : [];
			items.push(...filterHits(normalizedItems, config));
			if (normalizedItems.length < pageSize) break;
		}

		const errors: ParseResult['errors'] = [];
		const enriched: Record<string, unknown>[] = [];
		for (let start = 0; start < items.length; start += DETAIL_CONCURRENCY) {
			const batch = await Promise.all(
				items.slice(start, start + DETAIL_CONCURRENCY).map(async (item, offset) => {
					const id = readId(item.id);
					let message = 'Missing opportunity ID';
					if (id) {
						for (let attempt = 0; attempt < 2; attempt += 1) {
							const { fetchResult, data } = await fetchJson(DETAIL_URL, {
								method: 'POST',
								headers: { 'Content-Type': 'application/json' },
								body: JSON.stringify({ opportunityId: Number(id) }),
								timeoutMs: 10_000
							});
							const synopsis = getPath(data, 'data.synopsis');
							const forecast = getPath(data, 'data.forecast');
							if (
								fetchResult.success &&
								Number(getPath(data, 'errorcode') ?? 0) === 0 &&
								(synopsis || forecast)
							) {
								return mergeDetails(item, synopsis, forecast);
							}
							message = fetchResult.errorMessage ?? 'No opportunity details returned';
						}
					}
					errors.push({
						itemIndex: start + offset,
						message: `Grants.gov opportunity ${id ?? '(unknown)'}: ${message}`,
						context: 'grants-gov.detail'
					});
					return null;
				})
			);
			enriched.push(...batch.filter((item) => item !== null));
		}

		errors.sort((a, b) => (a.itemIndex ?? 0) - (b.itemIndex ?? 0));
		const rawContent = JSON.stringify({ items: enriched, errors });
		return {
			success: true,
			status: 'success',
			httpStatusCode: lastFetch?.httpStatusCode ?? 200,
			responseTimeMs: lastFetch?.responseTimeMs ?? 0,
			rawContent,
			contentHash: sha256(rawContent),
			contentSizeBytes: Buffer.byteLength(rawContent, 'utf8'),
			errorMessage: null,
			errorCategory: null,
			headers: lastFetch?.headers ?? {}
		};
	},

	async parse(rawContent, config): Promise<ParseResult> {
		try {
			const payload = JSON.parse(rawContent) as {
				items?: unknown[];
				errors?: ParseResult['errors'];
			};
			const items = filterHits(payload.items ?? [], config as GrantsGovConfig).map((entry) => ({
				fields: entry,
				sourceItemId: readString(entry.opportunityNumber) ?? readId(entry.id),
				sourceItemUrl: normalizeUrl(opportunityUrl(entry))
			}));
			return { success: true, items, totalFound: items.length, errors: payload.errors ?? [] };
		} catch (error) {
			return {
				success: false,
				items: [],
				totalFound: 0,
				errors: [
					{
						itemIndex: null,
						message: error instanceof Error ? error.message : 'Failed to parse Grants.gov payload',
						context: 'grants-gov.parse'
					}
				]
			};
		}
	},

	async normalize(items): Promise<NormalizeResult> {
		const records: NormalizedFunding[] = [];
		const errors: NormalizeResult['errors'] = [];
		items.forEach((item, index) => {
			try {
				const fields = item.fields;
				// search2 hits name their fields title, number, agency and agencyCode;
				// older payloads use opportunityTitle, opportunityNumber and agencyName.
				const agency = agencyName(
					decodeText(readString(fields.agencyName) ?? readString(fields.agency)),
					readString(fields.agencyCode)
				);
				const link = normalizeUrl(opportunityUrl(fields));
				const status = opportunityStatus(fields.oppStatus);
				const closeDate = status === 'upcoming' ? null : parseDateLike(fields.closeDate);
				const description = cleanText(
					readString(fields.synopsis) ?? readString(fields.description)
				);
				const deadlineNote = cleanText(readString(fields.closeDateExplanation));
				records.push({
					coil: 'funding',
					title:
						decodeText(
							readString(fields.opportunityTitle) ??
								readString(fields.synopsisTitle) ??
								readString(fields.title)
						) ?? 'Untitled funding',
					description: deadlineNote
						? [description, 'Deadline note: ' + deadlineNote].filter(Boolean).join('\n\n')
						: description,
					url: link,
					organization_name: agency,
					organization_id: null,
					tags: splitTags(fields.categoryExplanation).flatMap((tag) => decodeText(tag) ?? []),
					region: 'US',
					image_url: null,
					funding_type: 'grant',
					amount_min: parseNumberLike(fields.awardFloor) || null,
					amount_max: parseNumberLike(fields.awardCeiling) || null,
					amount_description:
						parseNumberLike(fields.estimatedFunding) === 0 ||
						/^none$/i.test(readString(fields.estimatedFunding) ?? '')
							? null
							: (readString(fields.estimatedFundingFormatted) ?? readId(fields.estimatedFunding)),
					deadline: closeDate,
					// search2 has no rolling field, and a blank close date (usual on a
					// forecast) means only that none is given.
					is_rolling:
						status !== 'upcoming' &&
						!closeDate &&
						statesRolling(
							[fields.closeDate, fields.closeDateExplanation],
							[fields.synopsis, fields.description]
						),
					eligibility: plainText(readString(fields.eligibleApplicants)),
					funder_name: agency,
					funder_url: normalizeUrl(readString(fields.agencyUrl)),
					application_url: link,
					opportunity_number: readString(fields.opportunityNumber) ?? readString(fields.number),
					cfda_number: readString(fields.cfdaNumber) ?? readStringList(fields.cfdaList),
					status
				});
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
		try {
			new URL(selectSourceUrl(source as SourceRecord, config));
		} catch {
			errors.push('Grants.gov adapter requires a valid API URL.');
		}
		return { valid: errors.length === 0, errors, warnings: [] };
	}
};

function filterHits(items: unknown[], config: GrantsGovConfig): Record<string, unknown>[] {
	const { exclude_agencies = [], native_title_agencies = [] } = config;
	return items
		.filter(
			(entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object'
		)
		.filter((entry) => {
			const from = (codes: string[]) =>
				codes.some((code) => readString(entry.agencyCode)?.startsWith(code));
			if (from(exclude_agencies)) return false;
			const title = readString(entry.opportunityTitle) ?? readString(entry.title) ?? '';
			return !from(native_title_agencies) || NATIVE_TITLE.test(title);
		});
}

function mergeDetails(item: Record<string, unknown>, synopsis: unknown, forecast: unknown) {
	const details = synopsis ?? forecast;
	const detail = {
		synopsis: getPath(synopsis, 'synopsisDesc') ?? getPath(forecast, 'forecastDesc'),
		eligibleApplicants: getPath(details, 'applicantEligibilityDesc'),
		awardFloor: getPath(details, 'awardFloor'),
		awardCeiling: getPath(details, 'awardCeiling'),
		estimatedFunding: getPath(details, 'estimatedFunding'),
		estimatedFundingFormatted: getPath(details, 'estimatedFundingFormatted'),
		// The API's responseDate includes a time zone even though the deadline is a day.
		closeDate:
			readString(item.closeDate) ?? readString(getPath(synopsis, 'responseDateStr'))?.slice(0, 10),
		closeDateExplanation: getPath(synopsis, 'responseDateDesc'),
		estApplicationResponseDate: getPath(forecast, 'estApplicationResponseDate'),
		oppStatus: !readString(item.oppStatus) && forecast && !synopsis ? 'forecasted' : undefined
	};
	return {
		...item,
		...Object.fromEntries(
			Object.entries(detail).filter(([, value]) => readString(value) || typeof value === 'number')
		)
	};
}

function getPath(data: unknown, path: string) {
	return path.split('.').reduce<unknown>((current, segment) => {
		if (!current || typeof current !== 'object') return undefined;
		return (current as Record<string, unknown>)[segment];
	}, data);
}

/**
 * "Administration for Children and Families - ORR" under code HHS-ACF-ORR ends in the office's
 * code. An ending is dropped only when the agency code ends with it, so "- FEMA" under DHS-DHS
 * stays. A leading office number such as "69A345" goes too.
 */
function agencyName(name: string | null, code: string | null): string | null {
	if (!name) return null;
	const [, plain, ending] =
		name.match(/^(.*?)(?:\s*-\s*|\s{2,})([A-Za-z/]+)(?: Production)?$/) ?? [];
	const office = code?.split('-').at(-1) ?? '';
	const repeated = ending
		?.split('/')
		.some((part) => /^[A-Z]{2,}$/.test(part) && office.endsWith(part));
	return (repeated ? plain! : name).replace(/^\d{2}[A-Z]\d{3,4}\s+/, '').replace(/\s+/g, ' ');
}

/** The listing's own link, or its Grants.gov detail page when a search2 hit has only an id. */
function opportunityStatus(value: unknown): NormalizedFunding['status'] {
	const status = readString(value)?.toLowerCase() ?? '';
	if (status.includes('forecast')) return 'upcoming';
	// A closed or archived opportunity no longer takes applications.
	if (status.includes('closed') || status.includes('archived')) return 'closed';
	return 'open';
}

function opportunityUrl(fields: Record<string, unknown>): string | null {
	const link =
		readString(fields.opportunityLink) ??
		readString(fields.opportunityUrl) ??
		readString(fields.url);
	if (link) return link;
	const id = readId(fields.id);
	return id ? `https://www.grants.gov/search-results-detail/${encodeURIComponent(id)}` : null;
}

function readId(value: unknown): string | null {
	if (typeof value === 'number' && Number.isFinite(value)) return String(value);
	return readString(value);
}

function readStringList(value: unknown): string | null {
	if (!Array.isArray(value)) return readString(value);
	const parts = value.map(readString).filter((part): part is string => Boolean(part));
	return parts.length > 0 ? parts.join(', ') : null;
}

/**
 * Turns "&ndash;" and other character references into the characters, once. Each one is parsed
 * alone, so the rest of the text is never read as HTML. Not for descriptions, which are HTML.
 */
function decodeText(value: string | null): string | null {
	const decoded = value?.replace(/&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi, (reference) =>
		load(reference, null, false).text()
	);
	return decoded?.trim() || null;
}

/** A field that may hold markup, as plain text. Tags go first, so an encoded "<" stays text. */
function plainText(value: string | null): string | null {
	const untagged = value
		?.replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
		.replace(/<[^>]+>/g, ' ');
	return (
		decodeText(untagged ?? null)
			?.replace(/\uFEFF/g, '')
			.replace(/\s+/g, ' ')
			.trim() || null
	);
}

function readString(value: unknown): string | null {
	return typeof value === 'string' && value.trim() ? value.trim() : null;
}
