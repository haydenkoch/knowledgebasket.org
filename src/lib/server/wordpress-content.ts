import { env } from '$env/dynamic/private';
import { error } from '@sveltejs/kit';
import contract from '../../../infra/wordpress/content-contract.json';

export type WordPressContentKind = keyof typeof contract.entities;
export type WordPressRelations = {
	organizationName?: string;
	organizationSlug?: string;
	venueName?: string;
	venueSlug?: string;
	audiences?: string[];
	typeGroups?: string[];
};
export const usesWordPressContent = () => env.CONTENT_PROVIDER === 'wordpress';
type Filters = Record<string, string>;

export async function wordpressPage<T>(
	kind: WordPressContentKind,
	filters: Filters = {},
	page = 1,
	limit = 100
) {
	const base = new URL(env.CMS_INTERNAL_URL ?? '');
	if (
		base.protocol !== 'https:' &&
		!(base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname))
	) {
		throw error(503, 'WordPress content transport must use HTTPS.');
	}
	const url = new URL(`/wp-json/kb/v1/content/${kind}`, base);
	url.search = new URLSearchParams({
		...filters,
		page: String(page),
		per_page: String(limit)
	}).toString();
	const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
	if (!response.ok) throw error(503, 'WordPress content is unavailable.');
	const data = await response.json();
	if (
		!Array.isArray(data.items) ||
		!Number.isSafeInteger(data.total) ||
		!Number.isSafeInteger(data.pages)
	) {
		throw error(503, 'Invalid WordPress content response.');
	}
	const dateFields = Object.entries(contract.entities[kind].fields)
		.filter(([, field]) => field.type === 'date')
		.map(([name]) => name);
	const items = data.items.map((row: Record<string, unknown>) => {
		if (
			typeof row.id !== 'string' ||
			typeof row.slug !== 'string' ||
			row.status !== 'published' ||
			row.visibility !== 'public' ||
			row.unlisted === true
		) {
			throw error(503, 'WordPress returned non-public content.');
		}
		for (const field of dateFields) {
			if (row[field]) {
				const value = new Date(String(row[field]));
				if (!Number.isFinite(value.getTime())) throw error(503, 'Invalid WordPress content date.');
				row[field] = value;
			}
		}
		return row as T & WordPressRelations;
	});
	return { items, total: data.total as number, pages: data.pages as number };
}

export async function wordpressRows<T>(
	kind: WordPressContentKind,
	filters: Filters = {}
): Promise<Array<T & WordPressRelations>> {
	const first = await wordpressPage<T>(kind, filters);
	// Compatibility for existing collection loaders. Large collections must use paginated search.
	if (first.pages > 100)
		throw error(503, 'This collection requires the paginated WordPress search adapter.');
	const rows = [...first.items];
	for (let page = 2; page <= first.pages; page++)
		rows.push(...(await wordpressPage<T>(kind, filters, page)).items);
	return rows;
}

export async function wordpressItem<T, Item>(
	kind: WordPressContentKind,
	filters: Filters,
	mapper: (row: T & WordPressRelations, extra: WordPressRelations) => Item
): Promise<Item | null> {
	const [row] = (await wordpressPage<T>(kind, filters, 1, 1)).items;
	return row ? mapper(row, row) : null;
}

export function wordpressHomepageRows<
	T extends {
		id: string;
		title?: string;
		name?: string;
		startDate?: Date | null;
		endDate?: Date | null;
		deadline?: Date | null;
		publishedAt?: Date | null;
	}
>(
	rows: T[],
	opts: {
		limit: number;
		sortBy: string;
		sortDir: 'asc' | 'desc';
		futureOnly?: boolean;
		excludedIds?: string[];
		searchQuery?: string;
	}
) {
	const query = opts.searchQuery?.trim().toLowerCase();
	const filtered = rows.filter((row) => {
		if (opts.excludedIds?.includes(row.id)) return false;
		if (query && !JSON.stringify(row).toLowerCase().includes(query)) return false;
		const end = row.endDate ?? row.startDate ?? row.deadline;
		return !opts.futureOnly || !end || end.getTime() >= Date.now();
	});
	const value = (row: T) =>
		opts.sortBy === 'title'
			? (row.title ?? row.name ?? '')
			: ((opts.sortBy === 'date'
					? row.startDate
					: opts.sortBy === 'deadline'
						? row.deadline
						: row.publishedAt
				)?.getTime() ?? 0);
	filtered.sort((a, b) => {
		const av = value(a),
			bv = value(b);
		const result = av < bv ? -1 : av > bv ? 1 : 0;
		return opts.sortDir === 'asc' ? result : -result;
	});
	return filtered.slice(0, opts.limit);
}
