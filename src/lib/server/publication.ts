import { fail } from '@sveltejs/kit';
import { isValidHttpUrl } from '$lib/server/admin-content';
import { isRollingFundingStatus } from '$lib/server/content-expiry';
import { isDeadlinePast } from '$lib/utils/deadline';
import { stripHtml } from '$lib/utils/format';

type DateValue = string | Date | null;
type Listing =
	| { kind: 'events'; startDate?: DateValue; endDate?: DateValue }
	| {
			kind: 'jobs';
			employerName?: string | null;
			applyUrl?: string | null;
			applicationInstructions?: string | null;
			applicationDeadline?: DateValue;
	  }
	| {
			kind: 'funding';
			funderName?: string | null;
			applyUrl?: string | null;
			applicationStatus?: string | null;
			deadline?: DateValue;
	  }
	| {
			kind: 'toolbox';
			resourceType?: string | null;
			contentMode?: string | null;
			externalUrl?: string | null;
			fileUrl?: string | null;
			body?: string | null;
	  }
	| {
			kind: 'red-pages';
			tribalAffiliation?: string | null;
			website?: string | null;
			phone?: string | null;
			email?: string | null;
			address?: string | null;
	  };

function link(value?: string | null) {
	return value?.trim() && isValidHttpUrl(value);
}

export function publicationIssue(item: Listing): string | undefined {
	switch (item.kind) {
		case 'events': {
			if (!item.startDate || !Number.isFinite(+new Date(item.startDate)))
				return 'Add a valid event start date.';
			if (item.endDate && !(new Date(item.endDate) >= new Date(item.startDate)))
				return 'Choose an end date on or after the start.';
			break;
		}
		case 'jobs':
			if (isDeadlinePast(item.applicationDeadline))
				return 'The application deadline has passed. Check the date before publishing.';
			if (!link(item.applyUrl) && !stripHtml(item.applicationInstructions ?? '').trim())
				return 'Add an application link or instructions.';
			break;
		case 'funding':
			if (item.applicationStatus?.trim().toLowerCase() === 'closed')
				return 'Applications are closed. Check the application status.';
			if (!isRollingFundingStatus(item.applicationStatus) && isDeadlinePast(item.deadline))
				return 'The funding deadline has passed. Check the date before publishing.';
			if (!item.applyUrl?.trim()) return 'Add an application link.';
			if (!link(item.applyUrl)) return 'Add a valid application link.';
			break;
		case 'red-pages':
			if (
				!link(item.website) &&
				!item.phone?.trim() &&
				!item.email?.trim() &&
				!item.address?.trim()
			)
				return 'Add a public website, phone number, email or address.';
			break;
		case 'toolbox':
			if (item.contentMode === 'hosted')
				return stripHtml(item.body ?? '').trim() ? undefined : 'Add the resource content.';
			if (item.contentMode === 'file') return link(item.fileUrl) ? undefined : 'Add a file link.';
			if (!link(item.externalUrl)) return 'Add a valid resource link.';
			break;
	}
}

/**
 * What stops a stored listing from being published. A draft is saved without these details, so
 * they are asked for here. An import can lack them, because its source may never say.
 */
export function listingIssue(item: Listing): string | undefined {
	if (item.kind === 'jobs' && !item.employerName?.trim()) return 'Add the employer.';
	if (item.kind === 'funding' && !item.funderName?.trim()) return 'Add the funder.';
	if (item.kind === 'red-pages' && !item.tribalAffiliation?.trim())
		return 'Add the Tribal affiliation.';
	if (item.kind === 'toolbox' && !item.resourceType?.trim()) return 'Choose a resource type.';
	return publicationIssue(item);
}

/** Staff can publish a listing as they add it, if it has what any published listing needs. */
export function newListingState(kind: Listing['kind'], formData: FormData, staffId?: string) {
	const publish = formData.get('status') === 'published';
	return {
		issue: publish
			? publicationIssue({ ...Object.fromEntries(formData), kind } as Listing)
			: undefined,
		fields: {
			status: publish ? ('published' as const) : ('draft' as const),
			publishedAt: publish ? new Date() : undefined,
			reviewedById: publish ? staffId : undefined
		}
	};
}

export class PublicationError extends Error {}

export function requirePublishable(item: Listing, issueWith = publicationIssue) {
	const issue = issueWith(item);
	if (issue) throw new PublicationError(issue);
}

export async function moderationResult(operation: Promise<unknown>) {
	try {
		const result = await operation;
		if (!result) return fail(409, { error: 'Someone else changed this first.' });
		return { success: true };
	} catch (error) {
		if (error instanceof PublicationError) return fail(400, { error: error.message });
		throw error;
	}
}

/** What happened to the ones that were no longer as the page showed them. */
export const leftText = (left: number) =>
	`${left} had already changed, so ${left === 1 ? 'it was left as it is' : 'they were left as they are'}.`;

export async function approveSelection(
	ids: string[],
	reviewerId: string,
	approve: (id: string, reviewer: string, pendingOnly: boolean) => Promise<unknown>,
	/** The ones the page showed as in review. A decision a colleague made since then stands. */
	shownPending: FormDataEntryValue[] = []
) {
	let count = 0;
	let refused = 0;
	const problems = new Set<string>();
	const skippedIds: string[] = [];
	const selected = new Set(ids);
	for (const id of selected) {
		try {
			if (await approve(id, reviewerId, shownPending.includes(id))) count++;
			else skippedIds.push(id);
		} catch (error) {
			if (!(error instanceof PublicationError)) throw error;
			skippedIds.push(id);
			refused++;
			problems.add(error.message);
		}
	}
	const skipped = selected.size - count;
	if (skipped) {
		const [problem] = problems;
		const left = skipped - refused;
		const not = `${refused} ${refused === 1 ? 'was' : 'were'} not published`;
		return fail(400, {
			count,
			skipped,
			skippedIds,
			problem,
			error: [
				count ? `${count} published.` : '',
				left ? leftText(left) : '',
				problems.size === 1
					? `${not}: ${problem}`
					: refused
						? `${not}. Open each one to see what is missing.`
						: ''
			]
				.filter(Boolean)
				.join(' ')
		});
	}
	return { success: true, count, skipped };
}
