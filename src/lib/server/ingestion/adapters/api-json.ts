import {
	extractPath,
	fetchJson,
	httpUrl,
	parseDateLike,
	parseNumberLike,
	resolveAdapterHeaders,
	selectSourceUrl,
	sha256,
	splitTags,
	statesRolling
} from '../shared';
import { normalizeListedJob } from './job-fields';
import { normalizeUrl } from '../dedupe';
import type {
	AdapterConfig,
	ConfigValidationResult,
	FetchResult,
	IngestionAdapter,
	NormalizeResult,
	NormalizedFunding,
	NormalizedJob,
	NormalizedRedPagesEntry,
	ParseResult,
	SourceRecord
} from '../types';

type ApiAdapterConfig = AdapterConfig & {
	method?: 'GET' | 'POST';
	query_params?: Record<string, string>;
	headers?: Record<string, string>;
	items_path?: string;
	fieldMap?: Record<string, string>;
	pagination?: {
		type: 'offset' | 'cursor' | 'page';
		param_name: string;
		page_size: number;
		max_pages: number;
	};
	__sourceSlug?: string;
};

export const apiJsonAdapter: IngestionAdapter = {
	adapterType: 'api_json',
	displayName: 'Generic JSON API',
	supportedCoils: ['funding', 'red_pages', 'jobs'],

	async fetch(source): Promise<FetchResult> {
		const config = source.adapterConfig as ApiAdapterConfig;
		const resolved = resolveApiConfig(source, config);
		if (resolved.mode === 'arcgis') {
			return fetchArcGisFeatures(
				resolved.serviceUrl,
				resolved.outFields,
				resolved.maxPages,
				resolved.pageSize
			);
		}

		const aggregatedItems: unknown[] = [];
		let pagesFetched = 0;
		let lastFetch: FetchResult | null = null;
		let cursor: string | null = null;

		for (let page = 0; page < resolved.maxPages; page += 1) {
			const query = { ...resolved.queryParams };
			if (resolved.pagination) {
				if (resolved.pagination.type === 'page') {
					query[resolved.pagination.paramName] = String(page + 1);
				} else if (resolved.pagination.type === 'offset') {
					query[resolved.pagination.paramName] = String(page * resolved.pagination.pageSize);
				} else if (cursor) {
					query[resolved.pagination.paramName] = cursor;
				}
			}

			const body = resolved.method === 'POST' ? JSON.stringify(query) : undefined;
			const queryParams = resolved.method === 'GET' ? query : undefined;
			const { fetchResult, data } = await fetchJson<Record<string, unknown>>(resolved.url, {
				method: resolved.method,
				headers: {
					'Content-Type': 'application/json',
					...resolved.headers
				},
				query: queryParams,
				body
			});
			lastFetch = fetchResult;
			if (!fetchResult.success) return fetchResult;

			const pageItems = extractPath(data, resolved.itemsPath);
			if (!Array.isArray(pageItems)) {
				return invalidReply(fetchResult, 'Expected a list at items_path: ' + resolved.itemsPath);
			}
			const fieldMap = config.fieldMap;
			aggregatedItems.push(
				...(fieldMap ? pageItems.map((row) => mapJobRow(row, fieldMap)) : pageItems)
			);
			pagesFetched += 1;

			if (!resolved.pagination || pageItems.length < resolved.pagination.pageSize) break;
			if (resolved.pagination.type === 'cursor') {
				// Without the API's next cursor the same page would be read again.
				cursor = readString(data?.next_cursor) ?? readString(data?.nextCursor);
				if (!cursor) break;
			}
		}

		const rawContent = JSON.stringify({ items: aggregatedItems, pagesFetched });
		return {
			success: true,
			status: 'success' as const,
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

	async parse(rawContent): Promise<ParseResult> {
		try {
			const parsed = JSON.parse(rawContent) as { items?: unknown[] };
			const items = (parsed.items ?? [])
				.filter(
					(entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object'
				)
				.map((entry) => ({
					fields: entry,
					sourceItemId:
						readString(entry.id) ??
						readString(entry.objectid) ??
						readString(entry.OBJECTID) ??
						null,
					sourceItemUrl: normalizeUrl(readString(entry.url) ?? readString(entry.website))
				}));
			return { success: true, items, totalFound: items.length, errors: [] };
		} catch (error) {
			return {
				success: false,
				items: [],
				totalFound: 0,
				errors: [
					{
						itemIndex: null,
						message: error instanceof Error ? error.message : 'Failed to parse JSON payload',
						context: 'api-json.parse'
					}
				]
			};
		}
	},

	async normalize(items, coil, config): Promise<NormalizeResult> {
		const errors: NormalizeResult['errors'] = [];
		const records: Array<NormalizedFunding | NormalizedRedPagesEntry | NormalizedJob> = [];
		items.forEach((item, index) => {
			try {
				if (coil === 'funding') {
					records.push(normalizeFunding(item.fields));
				} else if (coil === 'red_pages') {
					records.push(normalizeRedPages(item.fields));
				} else if (coil === 'jobs') {
					records.push(normalizeListedJob(item.fields, config));
				} else {
					throw new Error(`api_json does not support ${coil}`);
				}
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
		let resolved: ReturnType<typeof resolveApiConfig>;
		try {
			resolved = resolveApiConfig(source as SourceRecord, config as ApiAdapterConfig);
		} catch (error) {
			return { valid: false, errors: [(error as Error).message], warnings: [] };
		}
		const errors = fieldMapErrors(config.fieldMap, source?.coils?.includes('jobs') ?? false);
		if (resolved.mode === 'request') {
			try {
				new URL(resolved.url);
			} catch {
				errors.push('API sources require a valid URL or fetch URL.');
			}
		}
		return { valid: errors.length === 0, errors, warnings: [] };
	}
};

const JOB_FIELD_NAMES = [
	'id',
	'title',
	'url',
	'location',
	'type',
	'department',
	'date',
	'deadline',
	'description',
	'pay_min',
	'pay_max',
	'pay_period',
	'pay'
];
const PATH = /^[\w-]+(?:\[\d+\])*(?:\.[\w-]+(?:\[\d+\])*)*$/;
const PLACEHOLDER = /\{([^{}]*)\}/g;

function fieldMapErrors(map: unknown, jobs: boolean): string[] {
	if (map === undefined && !jobs) return [];
	if (!map || typeof map !== 'object' || Array.isArray(map)) {
		return [
			jobs ? 'API jobs require a fieldMap with title and url.' : 'fieldMap must be an object.'
		];
	}
	const errors =
		jobs && !(Object.hasOwn(map, 'title') && Object.hasOwn(map, 'url'))
			? ['API jobs require a fieldMap with title and url.']
			: [];
	for (const [name, value] of Object.entries(map)) {
		if (!JOB_FIELD_NAMES.includes(name)) errors.push('Unknown fieldMap field: ' + name);
		const paths = typeof value === 'string' ? [...value.matchAll(PLACEHOLDER)] : [];
		const valid =
			typeof value === 'string' &&
			(PATH.test(value) ||
				(paths.length > 0 &&
					!/[{}]/.test(value.replace(PLACEHOLDER, '')) &&
					paths.every(([, path]) => PATH.test(path))));
		if (!valid)
			errors.push('fieldMap.' + name + ' must be a path or a template with paths in braces.');
	}
	return errors;
}

function mapJobRow(row: unknown, map: Record<string, string>) {
	return Object.fromEntries(
		Object.entries(map).map(([name, expression]) => {
			const pathValue = (path: string) => {
				const value = extractPath(row, path);
				return readString(value) === null ? null : (value as string | number);
			};
			let value = pathValue(expression);
			if (expression.includes('{')) {
				let missing = false;
				const stated: string[] = [];
				const rendered = expression.replace(PLACEHOLDER, (_, path: string) => {
					const part = readString(pathValue(path));
					if (part === null) missing = true;
					else stated.push(part);
					return part === null ? '' : name === 'url' ? encodeURIComponent(part) : part;
				});
				value = !missing
					? readString(rendered)
					: name === 'location'
						? readString(stated.join(', '))
						: null;
			}
			return [name, name === 'url' ? httpUrl(readString(value)) : value];
		})
	);
}

function invalidReply(fetchResult: FetchResult, errorMessage: string): FetchResult {
	return {
		...fetchResult,
		success: false,
		status: 'failure',
		errorCategory: 'parse',
		errorMessage,
		rawContent: null,
		contentHash: null
	};
}

function resolveApiConfig(source: SourceRecord, config: ApiAdapterConfig) {
	if (source.slug === 'bia-tribal-leaders') {
		return {
			mode: 'arcgis' as const,
			serviceUrl:
				'https://services1.arcgis.com/UxqqIfhng71wUT9x/arcgis/rest/services/TribalLeadership_Directory/FeatureServer/0',
			// A listing is built from these columns.
			outFields: [
				'OBJECTID',
				'tribefullname',
				'tribealternatename',
				'biaregion',
				'physicaladdress',
				'city',
				'state',
				'zipcode',
				'website'
			],
			pageSize: 200,
			maxPages: 10
		};
	}

	const url = selectSourceUrl(source, config);
	return {
		mode: 'request' as const,
		url,
		method: config.method ?? 'GET',
		queryParams: { ...(config.query_params ?? {}) },
		headers: resolveAdapterHeaders(config.headers, url),
		itemsPath: config.items_path ?? 'items',
		pagination: config.pagination
			? {
					type: config.pagination.type,
					paramName: config.pagination.param_name,
					pageSize: Number(config.pagination.page_size ?? 100),
					maxPages: Number(config.pagination.max_pages ?? 1)
				}
			: null,
		maxPages: Number(config.pagination?.max_pages ?? 1)
	};
}

async function fetchArcGisFeatures(
	serviceUrl: string,
	outFields: string[],
	maxPages: number,
	pageSize: number
) {
	const items: Array<Record<string, unknown>> = [];
	let lastFetch: FetchResult | null = null;

	for (let page = 0; page < maxPages; page += 1) {
		const queryUrl = `${serviceUrl}/query`;
		const { fetchResult, data } = await fetchJson<Record<string, unknown>>(queryUrl, {
			query: {
				where: '1=1',
				outFields: outFields.join(','),
				f: 'json',
				resultOffset: page * pageSize,
				resultRecordCount: pageSize
			}
		});
		lastFetch = fetchResult;
		if (!fetchResult.success || !data) return fetchResult;
		if (data.error) {
			return invalidReply(
				fetchResult,
				readString(extractPath(data.error, 'message')) ?? 'ArcGIS returned an error.'
			);
		}
		const features = extractPath(data, 'features');
		const rows = Array.isArray(features) ? features : [];
		const mapped = rows
			.map((entry) =>
				entry && typeof entry === 'object'
					? ((entry as Record<string, unknown>).attributes as Record<string, unknown> | undefined)
					: undefined
			)
			.filter((entry): entry is Record<string, unknown> => Boolean(entry))
			// The reply can carry columns that were not asked for.
			.map((entry) =>
				Object.fromEntries(Object.entries(entry).filter(([name]) => outFields.includes(name)))
			);
		items.push(...mapped);
		if (mapped.length < pageSize) break;
	}

	const rawContent = JSON.stringify({ items });
	return {
		success: true,
		status: 'success' as const,
		httpStatusCode: lastFetch?.httpStatusCode ?? 200,
		responseTimeMs: lastFetch?.responseTimeMs ?? 0,
		rawContent,
		contentHash: sha256(rawContent),
		contentSizeBytes: Buffer.byteLength(rawContent, 'utf8'),
		errorMessage: null,
		errorCategory: null,
		headers: lastFetch?.headers ?? {}
	};
}

export function normalizeFunding(fields: Record<string, unknown>): NormalizedFunding {
	const status = readString(fields.portal_status)?.toLowerCase();
	return {
		coil: 'funding',
		title: readString(fields.title) ?? readString(fields.name) ?? 'Untitled funding',
		description: readString(fields.description),
		url: normalizeUrl(readString(fields.url) ?? readString(fields.website)),
		organization_name: readString(fields.organization),
		organization_id: null,
		tags: splitTags(fields.tags),
		region: readString(fields.region),
		image_url: null,
		funding_type: 'grant',
		amount_min: parseNumberLike(fields.amount_min),
		amount_max: parseNumberLike(fields.amount_max),
		amount_description: readString(fields.amount_description),
		deadline: parseDateLike(fields.deadline),
		is_rolling:
			!parseDateLike(fields.deadline) &&
			statesRolling(
				[fields.deadline, ...splitTags(fields.tags)],
				[fields.title, fields.description]
			),
		eligibility: readString(fields.eligibility),
		funder_name: readString(fields.funder_name) ?? readString(fields.organization),
		funder_url: normalizeUrl(readString(fields.funder_url)),
		application_url: normalizeUrl(readString(fields.application_url) ?? readString(fields.url)),
		opportunity_number: readString(fields.opportunity_number),
		cfda_number: readString(fields.cfda_number),
		// Announced, but not taking applications yet.
		status: status?.startsWith('forecast') ? 'upcoming' : status === 'closed' ? 'closed' : 'open'
	};
}

function normalizeRedPages(fields: Record<string, unknown>): NormalizedRedPagesEntry {
	const title =
		readString(fields.tribefullname) ??
		readString(fields['Tribe Full Name']) ??
		readString(fields.organization) ??
		readString(fields.title) ??
		'Untitled listing';
	return {
		coil: 'red_pages',
		title,
		description: readString(fields.notes),
		url: normalizeUrl(readString(fields.website)),
		organization_name: readString(fields.organization),
		organization_id: null,
		tags: splitTags(fields.biaregion),
		region: readString(fields.state),
		image_url: null,
		organization_type: 'tribal_government',
		address: readString(fields.physicaladdress),
		city: readString(fields.city),
		state: readString(fields.state),
		zip: readString(fields.zipcode),
		phone: readString(fields.phone),
		email: readString(fields.email),
		website: normalizeUrl(readString(fields.website)),
		service_area: readString(fields.biaregion),
		tribal_affiliation: readString(fields.tribealternatename) ?? readString(fields.tribe),
		year_established: null
	};
}

function readString(value: unknown): string | null {
	// Spreadsheets and JSON APIs give ids and zip codes as numbers.
	if (typeof value === 'number' && Number.isFinite(value)) return String(value);
	return typeof value === 'string' && value.trim() ? value.trim() : null;
}
