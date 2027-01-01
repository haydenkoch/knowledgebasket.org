import { goto, preloadData } from '$app/navigation';
import type { CoilKey, coilPaths } from '$lib/data/kb';
import type { importReview } from '$lib/server/review-entries';

export type ReviewFact = { label: string; value: string; href?: string };

/** One thing waiting for a decision, as the inbox and import review list and preview it. */
export type ReviewEntry = {
	id: string;
	kind: CoilKey | 'source_candidates' | 'claims';
	/** The kind of listing it is or would become. A claim has none. */
	coil?: CoilKey;
	/** What it is, in the singular, such as "Event". */
	type: string;
	title: string;
	href:
		| `/admin/${(typeof coilPaths)[CoilKey]}/${string}`
		| `/admin/sources/review/${string}`
		| `/admin/organizations/${string}#claim-${string}`;
	details: string[];
	facts: ReviewFact[];
	/** Sanitized, with pictures removed. */
	html?: string;
	/** When it arrived. */
	at?: string;
	imageUrl?: string;
	logoUrl?: string;
	/** What must be fixed before it can be published. */
	issue?: string;
	/** The same as an instruction, when the listing can be edited. */
	fix?: string;
	/** Why an import needs a look: the first reason for its row, then all of them. */
	note?: string;
	reasons?: string[];
	previewHref?: `/admin/preview/${(typeof coilPaths)[CoilKey]}/${string}`;
	status?: string;
	/** Can be accepted together with others. */
	selectable?: boolean;
};

export type ImportReviewDetail = ReturnType<typeof importReview>;

/** Where "Open" leads after a decision: the listing it became, or else the import. */
export async function openDecided(href: string) {
	const loaded = await preloadData(href).catch(() => undefined);
	const review =
		loaded?.type === 'loaded' ? (loaded.data.review as ImportReviewDetail | undefined) : undefined;
	await goto(review?.listingHref ?? href);
}

let decidedAt = 0;
export const markDecided = () => (decidedAt = Date.now());
/** The next item takes the place of the one just decided, so a double click would decide that one too. */
export const justDecided = () => Date.now() - decidedAt < 500;

/** A title that fits a short message on one or two lines. */
export const shortTitle = (title: string) =>
	title.length > 60 ? title.slice(0, 57).trimEnd() + '…' : title;

/** Which of several listings were left out when publishing them together, and why. */
export function skippedText(
	data: Record<string, unknown> | undefined,
	titleOf: (id: string) => string | undefined,
	/** What was being done to them. */
	done = 'published'
) {
	const ids = Array.isArray(data?.skippedIds) ? data.skippedIds : [];
	const title = ids.length === 1 ? titleOf(ids[0]) : undefined;
	if (!title) return data?.error ? String(data.error) : undefined;
	return [
		data?.count ? `${data.count} ${done}.` : '',
		data?.problem
			? `“${shortTitle(title)}” was not ${done}. ${data.problem}`
			: `“${shortTitle(title)}” had already changed, so it was left as it is.`
	]
		.filter(Boolean)
		.join(' ');
}
