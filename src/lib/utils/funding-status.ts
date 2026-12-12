/**
 * Funding application statuses have been stored in several spellings
 * ("open", "Open", "Rolling / Ongoing", "rolling"). Filters, counts and the
 * search index compare exact values, so every reader and writer goes through
 * this canonical form.
 */
export const FUNDING_APPLICATION_STATUSES = ['open', 'rolling', 'coming_soon', 'closed'] as const;
export type FundingApplicationStatus = (typeof FUNDING_APPLICATION_STATUSES)[number];

export function normalizeFundingApplicationStatus(value: string | null | undefined): string {
	const raw = (value ?? '').trim().toLowerCase();
	if (!raw) return 'open';
	if (/rolling|ongoing/.test(raw)) return 'rolling';
	if (/coming[\s_-]*soon|upcoming/.test(raw)) return 'coming_soon';
	if (raw === 'open') return 'open';
	if (raw === 'closed') return 'closed';
	return raw.replace(/[\s-]+/g, '_');
}
