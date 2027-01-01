import type { FundingItem } from '$lib/data/kb';
import { isDeadlinePast } from './deadline';

/**
 * Funding application statuses have been stored in several spellings
 * ("open", "Open", "Rolling / Ongoing", "rolling"). Filters, counts and the
 * search index compare exact values, so every reader and writer goes through
 * this canonical form.
 */
export function normalizeFundingApplicationStatus(value: string | null | undefined): string {
	const raw = (value ?? '').trim().toLowerCase();
	if (!raw) return 'open';
	if (/rolling|ongoing/.test(raw)) return 'rolling';
	if (/coming[\s_-]*soon|upcoming/.test(raw)) return 'coming_soon';
	if (raw === 'open') return 'open';
	if (raw === 'closed') return 'closed';
	return raw.replace(/[\s-]+/g, '_');
}

/** A rolling program's deadline can be for a single round. */
export function isFundingClosed(
	item: Pick<FundingItem, 'status' | 'applicationStatus' | 'deadline'>
): boolean {
	const status = normalizeFundingApplicationStatus(item.applicationStatus);
	return (
		item.status === 'closed' ||
		status === 'closed' ||
		(status !== 'rolling' && isDeadlinePast(item.deadline))
	);
}
