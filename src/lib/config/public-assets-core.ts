import {
	encodeKey,
	parseStoredUrl,
	storageHostMatcher
} from '../../../scripts/lib/bucket-copy-plan.mjs';

function stripTrailingSlash(value: string): string {
	return value.replace(/\/+$/, '');
}

function normalizeObjectKey(objectKey: string): string {
	const normalized = objectKey.trim().replace(/^\/+/, '');
	if (!normalized) throw new Error('Object key is required');
	return normalized;
}

export function normalizePublicAssetBaseUrl(value: string): string {
	const normalized = stripTrailingSlash(value.trim());
	if (!normalized) throw new Error('PUBLIC_ASSET_BASE_URL is required');

	try {
		const parsed = new URL(normalized);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
			throw new Error('PUBLIC_ASSET_BASE_URL must use http or https.');
		}
	} catch (error) {
		if (error instanceof Error && error.message.includes('PUBLIC_ASSET_BASE_URL must use')) {
			throw error;
		}
		throw new Error('PUBLIC_ASSET_BASE_URL must be a valid absolute URL.');
	}

	return normalized;
}

export function buildPublicAssetUrlFromBase(baseUrl: string, objectKey: string): string {
	return `${normalizePublicAssetBaseUrl(baseUrl)}/${normalizeObjectKey(objectKey)}`;
}

function normalizeOptionalPublicAssetBaseUrl(value?: string | null): string | null {
	const normalized = value?.trim();
	return normalized ? normalizePublicAssetBaseUrl(normalized) : null;
}

export type LegacyObjectStorageRewriteOptions = {
	baseUrl?: string | null;
	/** Extra public hostnames (or `host:port`) of retired object storage to rewrite. */
	legacyHosts?: readonly string[];
};

/** Parses a comma- or space-separated list of hostnames, e.g. `LEGACY_ASSET_HOSTS`. */
export function parseLegacyAssetHosts(value: string | null | undefined): string[] {
	return (value ?? '')
		.split(/[\s,]+/)
		.map((host) => host.trim().toLowerCase())
		.filter(Boolean);
}

/**
 * Points a link to a stored file on a local, private-network or named legacy host at the asset
 * base, keeping any query or fragment. The key keeps its spelling when the read rule accepts it
 * (raw, or exactly as `encodeKey` writes it); any other spelling, such as lowercase percent
 * escapes, is written as `encodeKey` would, or the file would stay private. Absolute and protocol-relative
 * links are parsed by `parseStoredUrl`, the same parser the bucket copy uses, so every link the
 * copy counts as a stored file is one this rewrites. Site paths and other hosts -> null.
 */
export function rewriteLegacyLocalObjectStorageUrl(
	value: string,
	options?: LegacyObjectStorageRewriteOptions
): string | null {
	const baseUrl = normalizeOptionalPublicAssetBaseUrl(options?.baseUrl);
	if (!baseUrl) return null;
	const parsed = parseStoredUrl(value, storageHostMatcher(options?.legacyHosts ?? []));
	if (!parsed || parsed.relative) return null;
	const written = parsed.prefix === 'resources' ? `resources/${parsed.written}` : parsed.written;
	const path =
		written === parsed.key || written === encodeKey(parsed.key) ? written : encodeKey(parsed.key);
	return `${baseUrl}/${path}${parsed.suffix}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (!value || typeof value !== 'object') return false;
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

export function rewriteLegacyLocalObjectStorageUrlsInValue<T>(
	value: T,
	options?: LegacyObjectStorageRewriteOptions
): { value: T; changes: number } {
	if (typeof value === 'string') {
		const rewritten = rewriteLegacyLocalObjectStorageUrl(value, options);
		return {
			value: (rewritten ?? value) as T,
			changes: rewritten && rewritten !== value ? 1 : 0
		};
	}

	if (Array.isArray(value)) {
		let changes = 0;
		const nextValue = value.map((entry) => {
			const result = rewriteLegacyLocalObjectStorageUrlsInValue(entry, options);
			changes += result.changes;
			return result.value;
		});
		return {
			value: (changes > 0 ? nextValue : value) as T,
			changes
		};
	}

	if (isPlainObject(value)) {
		let changes = 0;
		const nextValue: Record<string, unknown> = {};

		for (const [key, entry] of Object.entries(value)) {
			const result = rewriteLegacyLocalObjectStorageUrlsInValue(entry, options);
			nextValue[key] = result.value;
			changes += result.changes;
		}

		return {
			value: (changes > 0 ? nextValue : value) as T,
			changes
		};
	}

	return { value, changes: 0 };
}
