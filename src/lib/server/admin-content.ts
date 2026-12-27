import { readPricingTiers } from '$lib/utils/event-pricing';
import { getEventTypeTags } from '$lib/utils/format';

export function parseString(formData: FormData, key: string): string {
	return formData.get(key)?.toString().trim() ?? '';
}

export function nullableString(formData: FormData, key: string): string | null {
	const value = parseString(formData, key);
	return value ? value : null;
}

export function parseDateValue(formData: FormData, key: string): Date | null {
	const value = parseString(formData, key);
	return value ? new Date(`${value}T00:00:00Z`) : null;
}

export function parseNumberValue(formData: FormData, key: string): number | null {
	const value = parseString(formData, key);
	if (!value) return null;
	const number = Number(value);
	return Number.isFinite(number) ? number : null;
}

export function parseList(formData: FormData, key: string): string[] | null {
	const value = parseString(formData, key);
	const items = value
		.split(/\r?\n|,/)
		.map((entry) => entry.trim())
		.filter(Boolean);
	return items.length > 0 ? items : null;
}

/** An event's ticket prices: none when left empty, null when they cannot be read. */
export function parsePricingTiers(formData: FormData) {
	const raw = parseString(formData, 'pricingTiers');
	if (!raw) return [];
	try {
		return readPricingTiers(JSON.parse(raw));
	} catch {
		return null;
	}
}

/** One entry per line. Names such as "First Nations, Inc." keep their commas. */
export function parseLines(formData: FormData, key: string): string[] {
	const entries = parseString(formData, key).split(/\r?\n/);
	return [...new Set(entries.map((entry) => entry.trim()).filter(Boolean))];
}

/** `parseLines` for a column that is empty when nothing is chosen. */
export function linesOrNull(formData: FormData, key: string): string[] | null {
	const lines = parseLines(formData, key);
	return lines.length ? lines : null;
}

/** An event's types, stored the way the public form stores them. Unchanged ones stay as they were. */
export function eventTypeFields(
	formData: FormData,
	current: { type?: string; types?: string[] } = {}
): { type: string | null; types: string[] | null } {
	const chosen = parseLines(formData, 'types');
	if (!formData.has('types') || chosen.join('\n') === getEventTypeTags(current).join('\n'))
		return { type: current.type ?? null, types: current.types ?? null };
	return { type: chosen.join(', ') || null, types: chosen.length ? chosen : null };
}

const socialNames: Record<string, string> = { 'youtu.be': 'youtube', 'fb.com': 'facebook' };

/**
 * Social links, one per line: "instagram: https://…", or only the address, which names itself.
 * A line that cannot be read becomes an issue, so nothing typed is dropped without a word.
 */
export function parseSocialLinks(
	issues: string[],
	formData: FormData,
	key: string
): Record<string, string> {
	const links: Record<string, string> = {};
	for (const line of parseString(formData, key).split(/\r?\n/)) {
		const typed = line.trim();
		if (!typed) continue;
		const [, name, rest] = /^(?!https?:)([^:/.]+):(.*)$/i.exec(typed) ?? [undefined, '', typed];
		const address = rest.trim();
		const url = /^https?:/i.test(address) ? address : `https://${address}`;
		const host = isValidHttpUrl(url) ? new URL(url).hostname.replace(/^www\./, '') : '';
		if (!host.includes('.') || /[\s@]/.test(address.split(/[/?#]/)[0])) {
			issues.push(`Check the social link “${typed}”. Paste its full web address.`);
			continue;
		}
		const platform = name.trim().toLowerCase() || socialNames[host] || host.split('.').at(-2)!;
		if (platform in links) {
			issues.push(
				`Two social links are called “${platform}”. Put a different name first, such as “${platform} shop: https://…”.`
			);
			continue;
		}
		links[platform] = url;
	}
	return links;
}

export function normalizeStatus<T extends string>(
	raw: FormDataEntryValue | null,
	allowed: readonly T[],
	fallback: T
): T {
	const value = typeof raw === 'string' ? raw.trim() : '';
	return allowed.includes(value as T) ? (value as T) : fallback;
}

export function isValidHttpUrl(value: string | null | undefined): boolean {
	const normalized = value?.trim() ?? '';
	if (!normalized) return true;
	try {
		const parsed = new URL(normalized);
		return parsed.protocol === 'http:' || parsed.protocol === 'https:';
	} catch {
		return false;
	}
}

export function validateRequired(
	issues: string[],
	value: string | null | undefined,
	message: string
): void {
	if (!value?.trim()) issues.push(message);
}

export function validateHttpUrl(
	issues: string[],
	value: string | null | undefined,
	message: string
): void {
	if (!isValidHttpUrl(value)) issues.push(message);
}

export function validateDateOrder(
	issues: string[],
	start: string | Date | null | undefined,
	end: string | Date | null | undefined,
	message: string
): void {
	if (!start || !end) return;
	const startDate = start instanceof Date ? start : new Date(start);
	const endDate = end instanceof Date ? end : new Date(end);
	if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) return;
	if (endDate.getTime() < startDate.getTime()) issues.push(message);
}

export function validateNumberOrder(
	issues: string[],
	min: number | null | undefined,
	max: number | null | undefined,
	message: string
): void {
	if (min == null || max == null) return;
	if (min > max) issues.push(message);
}

function coerceDate(value: string | Date | null | undefined): Date | null {
	if (!value) return null;
	if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * A draft is kept with only a title. A live listing can always be taken down, even when an older
 * one lacks details now required.
 */
export function detailsCanWait(formData: FormData): boolean {
	const status = parseString(formData, 'status');
	return (
		status === 'draft' ||
		(parseString(formData, 'loadedStatus') === 'published' && status !== 'published')
	);
}

type ModerationState = {
	publishedAt?: string | Date | null;
	rejectedAt?: string | Date | null;
	rejectionReason?: string | null;
	cancelledAt?: string | Date | null;
	reviewedById?: string | null;
};

export type ModerationStatus =
	| 'draft'
	| 'pending'
	| 'published'
	| 'rejected'
	| 'cancelled'
	| 'closed';

/**
 * The status to save from an admin edit form. If the listing closed (for
 * example by the expiry sweep) after the editor opened it as published, an
 * ordinary save keeps it closed; reopening needs choosing Published again.
 */
export function resolveEditedStatus<S extends string>(
	submitted: S,
	currentStatus: string | null | undefined,
	loadedStatus: string | null | undefined
): S | 'closed' {
	if (submitted === 'published' && currentStatus === 'closed' && loadedStatus === 'published') {
		return 'closed';
	}
	return submitted;
}

export function buildModerationFields(
	current: ModerationState,
	options: {
		status: ModerationStatus;
		reviewerId?: string | null;
		rejectionReason?: string | null;
		allowCancelled?: boolean;
		preservePublishedOnCancel?: boolean;
	}
) {
	const reviewerId = options.reviewerId ?? current.reviewedById ?? null;

	if (options.status === 'published') {
		return {
			status: options.status,
			publishedAt: coerceDate(current.publishedAt) ?? new Date(),
			rejectedAt: null,
			rejectionReason: null,
			cancelledAt: null,
			reviewedById: reviewerId
		};
	}

	if (options.status === 'rejected') {
		return {
			status: options.status,
			publishedAt: null,
			rejectedAt: coerceDate(current.rejectedAt) ?? new Date(),
			rejectionReason: options.rejectionReason ?? null,
			cancelledAt: null,
			reviewedById: reviewerId
		};
	}

	if (options.status === 'closed') {
		// A closed listing was public; keep when it was published.
		return {
			status: options.status,
			publishedAt: coerceDate(current.publishedAt) ?? null,
			rejectedAt: null,
			rejectionReason: null,
			cancelledAt: null,
			reviewedById: reviewerId
		};
	}

	if (options.status === 'cancelled' && options.allowCancelled) {
		return {
			status: options.status,
			publishedAt: options.preservePublishedOnCancel
				? (coerceDate(current.publishedAt) ?? null)
				: null,
			rejectedAt: null,
			rejectionReason: null,
			cancelledAt: coerceDate(current.cancelledAt) ?? new Date(),
			reviewedById: reviewerId
		};
	}

	return {
		status: options.status,
		publishedAt: null,
		rejectedAt: null,
		rejectionReason: null,
		cancelledAt: null,
		reviewedById: current.reviewedById ?? null
	};
}

/** `%value%` for ILIKE, with the user's own `%`, `_` and `\` matched literally. */
export function containsPattern(value: string): string {
	return `%${value.replace(/[\\%_]/g, '\\$&')}%`;
}
