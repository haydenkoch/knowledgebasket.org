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

export function applyFixedValues(
	record: NormalizedRecord,
	config: AdapterConfig
): NormalizedRecord {
	if (!config.fixedValues) return record;
	const result = { ...record };
	const remote =
		record.coil === 'jobs' && record.is_remote && remoteWithoutPlace(record.location_city);
	for (const [field, value] of Object.entries(config.fixedValues as Record<string, string>)) {
		if (!FIXED_FIELDS.includes(field) || !Object.hasOwn(result, field)) continue;
		if (field === 'location_state' && remote) continue;
		const current = Reflect.get(result, field);
		if (FILL_GAPS.includes(field) && current != null && current !== '') continue;
		Reflect.set(result, field, field === 'location_state' ? (stateCode(value) ?? value) : value);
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
	const errors = [...validation.errors, ...fixedValueErrors(config.fixedValues)];
	return {
		...validation,
		valid: validation.valid && errors.length === 0,
		errors,
		adapterDisplayName: adapter.displayName
	};
}
