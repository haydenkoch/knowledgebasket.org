import { adapterRegistry } from './registry';
import { remoteWithoutPlace, stateCode } from './shared';
import { ORGANIZATION_TYPES, RESOURCE_TYPES } from './types';
import type {
	AdapterConfig,
	ConfigValidationResult,
	NormalizedRecord,
	SourceRecord
} from './types';

const FILL_GAPS = ['region', 'location_city', 'location_state', 'timezone'];
const FIXED_FIELDS = [
	'organization_name',
	'funder_name',
	'publisher',
	'organization_type',
	'resource_type',
	'event_type',
	...FILL_GAPS
];

function fixedValueErrors(values: unknown): string[] {
	if (values === undefined) return [];
	if (!values || typeof values !== 'object' || Array.isArray(values)) {
		return ['fixedValues must be an object of field names and text values.'];
	}
	return Object.entries(values).flatMap(([field, value]) => {
		if (!FIXED_FIELDS.includes(field)) return ['Unknown fixedValues field: ' + field];
		if (typeof value !== 'string') return ['fixedValues.' + field + ' must be text.'];
		const allowed: readonly string[] | undefined =
			field === 'organization_type'
				? ORGANIZATION_TYPES
				: field === 'resource_type'
					? RESOURCE_TYPES
					: undefined;
		return allowed && !allowed.includes(value)
			? ['Invalid fixedValues.' + field + ': ' + value]
			: [];
	});
}

function skipTitlesErrors(values: unknown): string[] {
	const valid =
		values === undefined ||
		(Array.isArray(values) && values.every((value) => typeof value === 'string' && value.trim()));
	return valid ? [] : ['skipTitles must be a list of texts, none of them empty.'];
}

/** Whether the title contains one of the source's `skipTitles` texts as whole words, in any case. */
export function hasSkippedTitle(record: NormalizedRecord, config: AdapterConfig): boolean {
	const plain = (text: string) => text.trim().replace(/\s+/g, ' ');
	return ((config.skipTitles as string[] | undefined) ?? []).some((value) => {
		const text = plain(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		return new RegExp(`(?<![\\p{L}\\p{N}])${text}(?![\\p{L}\\p{N}])`, 'iu').test(
			plain(record.title)
		);
	});
}

// The directory has its own names for a place.
const DIRECTORY_FIELDS: Record<string, string> = { location_city: 'city', location_state: 'state' };

export function applyFixedValues(
	record: NormalizedRecord,
	config: AdapterConfig
): NormalizedRecord {
	if (!config.fixedValues) return record;
	const result = { ...record };
	const remote =
		record.coil === 'jobs' && record.is_remote && remoteWithoutPlace(record.location_city);
	for (const [field, value] of Object.entries(config.fixedValues as Record<string, string>)) {
		const target = (record.coil === 'red_pages' && DIRECTORY_FIELDS[field]) || field;
		if (!FIXED_FIELDS.includes(field) || !Object.hasOwn(result, target)) continue;
		if (field.startsWith('location_') && remote) continue;
		const current = Reflect.get(result, target);
		if (FILL_GAPS.includes(field) && current != null && current !== '') continue;
		Reflect.set(result, target, field === 'location_state' ? (stateCode(value) ?? value) : value);
	}
	return result;
}

export function buildAdapterConfig(source: SourceRecord): AdapterConfig {
	return {
		...(source.adapterConfig as AdapterConfig),
		__sourceSlug: source.slug,
		__sourceUrl: source.sourceUrl,
		__fetchUrl: source.fetchUrl
	};
}

export function validateSourceConfig(source: SourceRecord): ConfigValidationResult & {
	adapterDisplayName: string | null;
} {
	if (!source.adapterType) {
		return {
			valid: false,
			errors: ['No adapter is configured for this source.'],
			warnings: [],
			adapterDisplayName: null
		};
	}

	const adapter = adapterRegistry.get(source.adapterType);
	if (!adapter) {
		return {
			valid: false,
			errors: [`No ingestion adapter is registered for ${source.adapterType}.`],
			warnings: [],
			adapterDisplayName: null
		};
	}

	const config = buildAdapterConfig(source);
	const validation = adapter.validateConfig(config, source);
	const errors = [
		...validation.errors,
		...fixedValueErrors(config.fixedValues),
		...skipTitlesErrors(config.skipTitles)
	];
	return {
		...validation,
		valid: validation.valid && errors.length === 0,
		errors,
		adapterDisplayName: adapter.displayName
	};
}
