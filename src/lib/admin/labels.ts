import {
	formatDisplayDate,
	formatDisplayDateTime,
	humanizeIdentifier
} from '$lib/utils/display.js';

/**
 * Operator-friendly label maps for all internal enum values used in the admin UI.
 * Use these instead of displaying raw database values.
 */

export const statusLabel: Record<string, string> = {
	pending: 'In review',
	pending_review: 'Needs review',
	needs_info: 'Waiting on info',
	published: 'Published',
	approved: 'Approved',
	auto_approved: 'Auto-approved',
	rejected: 'Rejected',
	cancelled: 'Cancelled',
	archived: 'Archived',
	draft: 'Draft',
	closed: 'Closed',
	unknown: 'Unknown'
};

export const healthLabel: Record<string, string> = {
	healthy: 'Working',
	degraded: 'Some problems',
	unhealthy: 'Failing',
	// The importer calls a source stale when its page stops changing, not when a check is late.
	stale: 'Nothing new lately',
	broken: 'Not working',
	auth_required: 'Sign-in needed',
	unknown: 'Not checked yet'
};

export const sourceStatusLabel: Record<string, string> = {
	discovered: 'Not set up',
	configuring: 'Setting up',
	active: 'Active',
	paused: 'Paused',
	deprecated: 'Retired',
	disabled: 'Off',
	manual_only: 'Checked by hand'
};

export const ingestionLabel: Record<string, string> = {
	manual_only: 'By hand',
	manual_with_reminder: 'By hand, with a reminder',
	rss_import: 'RSS feed',
	ical_import: 'Calendar feed',
	api_import: 'Data connection (API)',
	html_scrape: 'Reading the web page',
	directory_sync: 'Copying a directory',
	document_extraction: 'Reading documents',
	newsletter_triage: 'Email newsletter',
	hybrid: 'More than one way'
};
/** Nothing sends the reminder, so it is only named on sources that already have it. */
export const ingestionChoices = Object.fromEntries(
	Object.entries(ingestionLabel).filter(([method]) => method !== 'manual_with_reminder')
);

export const coilLabel: Record<string, string> = {
	events: 'Events',
	funding: 'Funding',
	jobs: 'Jobs',
	red_pages: 'Red Pages',
	redpages: 'Red Pages',
	toolbox: 'Toolbox'
};

export const dedupeLabel: Record<string, string> = {
	new: 'New item',
	duplicate: 'Same listing',
	update: 'Update to existing listing',
	ambiguous: 'Needs review'
};

export const priorityLabel: Record<string, string> = {
	high: 'High priority',
	normal: 'Normal',
	low: 'Low priority'
};

export const categoryLabel: Record<string, string> = {
	government_federal: 'Government (Federal)',
	government_state: 'Government (State)',
	government_tribal: 'Government (Tribal)',
	nonprofit: 'Nonprofit',
	foundation: 'Foundation',
	aggregator: 'Aggregator',
	news_media: 'News media',
	academic: 'Academic',
	professional_association: 'Professional association',
	private_business: 'Private business',
	community: 'Community'
};

export const rejectionLabel: Record<string, string> = {
	duplicate: 'Duplicate entry',
	irrelevant: 'Not relevant',
	expired: 'Already expired',
	low_quality: 'Needs more detail',
	inaccurate: 'Inaccurate information',
	incomplete: 'Missing key info',
	out_of_scope: 'Outside our scope',
	spam: 'Spam',
	other: 'Other reason'
};

export const curationReasonLabel: Record<string, string> = {
	'invalid config': 'Configuration problem',
	broken: 'Fetch is failing',
	'duplicate heavy': 'Many duplicates',
	'low yield': 'Rarely finds new items',
	'update heavy': 'Mostly updates, few new items',
	stale: 'Nothing new lately'
};

/** Look up a label from a map, falling back to a humanized version of the key. */
export function friendly(map: Record<string, string>, key: string | null | undefined): string {
	if (!key) return '—';
	return map[key] ?? humanizeIdentifier(key);
}

/** Format a ratio (0–1) as a percentage string. */
export function pct(ratio: number | null | undefined, decimals = 0): string {
	if (ratio == null || isNaN(ratio)) return '—';
	return `${(ratio * 100).toFixed(decimals)}%`;
}

/** Format a date as a friendly absolute date: "Apr 15, 2026" */
export function formatDate(date: Date | string | null | undefined): string {
	return formatDisplayDate(date);
}

/** A date for list rows: "Jun 10", with the year only when it is not this year. */
export function shortDate(date: Date | string | null | undefined): string {
	const year = formatDisplayDate(date, { year: 'numeric' });
	const thisYear = formatDisplayDate(new Date(), { year: 'numeric' });
	return formatDisplayDate(date, {
		month: 'short',
		day: 'numeric',
		...(year === thisYear ? {} : { year: 'numeric' })
	});
}

/** Format a date and time for admin metadata. */
export function formatDateTime(date: Date | string | null | undefined): string {
	return formatDisplayDateTime(date);
}

/** Format a date as a relative "time ago" string. */
export function timeAgo(date: Date | string | null | undefined): string {
	if (!date) return 'Never';
	const d = typeof date === 'string' ? new Date(date) : date;
	if (isNaN(d.getTime())) return '—';
	const diffMs = Date.now() - d.getTime();
	const diffSec = Math.floor(diffMs / 1000);
	if (diffSec < 60) return 'Just now';
	const diffMin = Math.floor(diffSec / 60);
	if (diffMin < 60) return `${diffMin}m ago`;
	const diffHr = Math.floor(diffMin / 60);
	if (diffHr < 24) return `${diffHr}h ago`;
	const diffDay = Math.floor(diffHr / 24);
	if (diffDay < 7) return `${diffDay}d ago`;
	if (diffDay < 30) return `${Math.floor(diffDay / 7)}w ago`;
	if (diffDay < 365) return `${Math.floor(diffDay / 30)}mo ago`;
	return `${Math.floor(diffDay / 365)}y ago`;
}

/** The letters shown when a person has no photo. */
export const initials = (person: { name?: string | null; email: string }) =>
	(person.name || person.email)
		.split(/\s+/)
		.slice(0, 2)
		.map((word) => word[0]?.toUpperCase())
		.join('');
