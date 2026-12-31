import { shortDate } from '$lib/admin/labels';
import { holdReason } from '$lib/admin/source-state';
import type { ReviewEntry, ReviewFact } from '$lib/admin/review';
import { coilPaths, type BaseItem, type CoilKey } from '$lib/data/kb';
import type { getCandidateReviewDetail, ImportCandidateListItem } from './import-candidates';
import { mapCandidateToComparable } from './import-candidate-merge';
import { publicationIssue } from './publication';
import { sanitizeRichTextHtml } from './sanitize-rich-text';
import { formatDisplayDateTime, formatDisplayValue, isUrlLike } from '$lib/utils/display';
import { isDeadlinePast } from '$lib/utils/deadline';
import { money, stripHtml } from '$lib/utils/format';

const typeNames: Record<CoilKey, string> = {
	events: 'Event',
	funding: 'Funding',
	jobs: 'Job',
	redpages: 'Red Pages listing',
	toolbox: 'Toolbox resource'
};

/** Names for imported fields, in the order staff read them. */
const importFields: Record<string, string> = {
	title: 'Title',
	start_date: 'Starts',
	end_date: 'Ends',
	timezone: 'Time zone',
	deadline: 'Deadline',
	closing_date: 'Deadline',
	status: 'Applications',
	location: 'Location',
	location_name: 'Location',
	location_address: 'Address',
	location_city: 'City',
	location_state: 'State',
	is_virtual: 'Online',
	virtual_url: 'Online link',
	organization_name: 'Organization',
	funder_name: 'Funder',
	publisher: 'Publisher',
	event_type: 'Type',
	funding_type: 'Type',
	job_type: 'Type',
	resource_type: 'Type',
	organization_type: 'Type',
	format: 'Format',
	department: 'Department',
	work_arrangement: 'Remote work',
	is_remote: 'Remote',
	is_hybrid: 'Hybrid',
	amount_description: 'Amount',
	amount_min: 'Lowest amount',
	amount_max: 'Highest amount',
	salary_description: 'Pay',
	salary_min: 'Lowest pay',
	salary_max: 'Highest pay',
	salary_period: 'Pay period',
	cost: 'Cost',
	eligibility: 'Who can apply',
	service_area: 'Service area',
	tribal_affiliation: 'Tribal affiliation',
	address: 'Address',
	city: 'City',
	state: 'State',
	region: 'Region',
	zip: 'ZIP code',
	phone: 'Phone',
	email: 'Email',
	website: 'Website',
	url: 'Link',
	registration_url: 'Registration',
	publication_date: 'Published',
	topics: 'Topics',
	tags: 'Tags',
	description: 'Description',
	image_url: 'Picture'
};

const fieldName = (field: string, coil?: string) =>
	coil === 'jobs' && field === 'organization_name'
		? 'Employer'
		: (importFields[field] ?? formatDisplayValue(field.replaceAll('_', ' ')));

/** A labelled value for the preview, or nothing when there is no value. */
export function fact(label: string, value: unknown): ReviewFact | undefined {
	if (value === undefined || value === null || value === '') return;
	const text = String(value).trim();
	if (!text) return;
	return isUrlLike(text)
		? { label, value: text.replace(/^https?:\/\/(www\.)?|\/$/gi, ''), href: text }
		: { label, value: stripHtml(text) };
}

/**
 * The description as the public page shows it. Pictures inside unreviewed text are left out:
 * opening the inbox must not send a request to a submitter's server.
 */
export function reviewHtml(description?: string | null) {
	return sanitizeRichTextHtml(description)?.replace(/<img\b[^>]*>/gi, '') || undefined;
}

export function submissionEntry(
	item: BaseItem & {
		slug?: string | null;
		imageUrl?: string;
		imageUrls?: string[];
		logoUrl?: string;
	},
	problem: string | undefined,
	details: (string | undefined)[],
	facts: (ReviewFact | undefined)[]
): ReviewEntry {
	return {
		id: item.id,
		kind: item.coil,
		coil: item.coil,
		type: typeNames[item.coil],
		title: item.title,
		href: `/admin/${coilPaths[item.coil]}/${item.id}`,
		previewHref: item.slug ? `/admin/preview/${coilPaths[item.coil]}/${item.id}` : undefined,
		logoUrl: item.logoUrl,
		imageUrl: item.imageUrl || item.imageUrls?.[0],
		issue: problem && (shortIssues[problem] ?? problem.replace(/\.$/, '')),
		fix: problem,
		details: details.filter((detail) => !!detail) as string[],
		at: item.createdAt,
		facts: facts.filter((entry) => !!entry),
		html: reviewHtml(item.description)
	};
}

function record(value: unknown): Record<string, unknown> {
	return value && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function fieldText(key: string, value: unknown): string {
	if (value === null || value === undefined || value === '') return '';
	if (key === 'description') return stripHtml(String(value));
	if (key === 'start_date' || key === 'end_date')
		return formatDisplayDateTime(String(value), undefined, '');
	if (typeof value === 'number' && /^(amount|salary)_(min|max)$/.test(key))
		return money(value, value) ?? '';
	if (key === 'image_url')
		return URL.canParse(String(value))
			? `Picture on ${new URL(String(value)).hostname.replace(/^www\./, '')}`
			: 'Picture';
	// One change can cover several stored fields, such as a place name with its address.
	if (typeof value === 'object' && !Array.isArray(value)) {
		const parts = Object.entries(value)
			.filter(([, part]) => part !== null && part !== false && part !== '')
			.map(([part, entry]) => (entry === true ? importFields[part] : fieldText(part, entry)));
		return parts.filter((part, i) => !parts.slice(0, i).some((p) => p.includes(part))).join(', ');
	}
	return stripHtml(formatDisplayValue(value, { key, fallback: '' }));
}

const matchReasons: Record<string, string> = {
	ambiguous: 'May already be listed',
	update: 'Changes an existing listing',
	duplicate: 'Already listed'
};
const flagReasons: Record<string, string> = {
	conflicting_dates: 'Dates disagree',
	ai_detected_conflict: 'Details disagree',
	ai_suggested_link: 'Link was suggested by AI'
};

/**
 * What would stop an import from being published as a new listing. Publishing checks this again;
 * here it is only so that staff know before they try.
 */
function importIssue(
	item: Pick<ImportCandidateListItem, 'coil' | 'urlRoles'>,
	fields: Record<string, unknown>
) {
	const text = (key: string) => fields[key] as string | null | undefined;
	const link = (...roles: string[]) =>
		roles
			.flatMap((role) => [record(item.urlRoles)[role]].flat())
			.map((entry) => record(entry).url)
			.find((url): url is string => typeof url === 'string' && !!url.trim());
	switch (item.coil) {
		case 'events':
			return publicationIssue({
				kind: 'events',
				startDate: text('start_date'),
				endDate: text('end_date')
			});
		case 'jobs':
			return publicationIssue({
				kind: 'jobs',
				applyUrl: link('application', 'canonical_item') ?? text('url'),
				applicationDeadline: text('closing_date')
			});
		case 'funding':
			return publicationIssue({
				kind: 'funding',
				applyUrl: link('application', 'canonical_item') ?? text('url'),
				applicationStatus: text('status'),
				deadline: text('deadline')
			});
		case 'red_pages':
			return publicationIssue({
				kind: 'red-pages',
				website: link('canonical_item') ?? text('website'),
				phone: text('phone'),
				email: text('email'),
				address: text('address')
			});
		case 'toolbox':
			return publicationIssue({
				kind: 'toolbox',
				contentMode: 'link',
				externalUrl: link('canonical_item') ?? text('url')
			});
	}
}

/** The same problems as short facts, to read at a glance in a list. */
const shortIssues: Record<string, string | undefined> = {
	'Add the employer.': 'No employer',
	'Add the funder.': 'No funder',
	'Add the Tribal affiliation.': 'No Tribal affiliation',
	'Choose a resource type.': 'No resource type',
	'Add a valid event start date.': 'No start date',
	'Choose an end date on or after the start.': 'Ends before it starts',
	'The application deadline has passed. Check the date before publishing.':
		'The deadline has passed',
	'The funding deadline has passed. Check the date before publishing.': 'The deadline has passed',
	'Applications are closed. Check the application status.': 'Applications are closed',
	'Add an application link or instructions.': 'No application link',
	'Add an application link.': 'No application link',
	'Add a valid application link.': 'Application link needs fixing',
	'Add a public website, phone number, email or address.': 'No contact details',
	'Add a valid resource link.': 'No link',
	'Add a file link.': 'No file link',
	'Add the resource content.': 'No article text'
};

const alreadyOver = 'The date has passed';
const onHold = 'Source on hold';

/** Why an import needs a person, most important first. */
export function importReasons(
	item: Pick<
		ImportCandidateListItem,
		| 'coil'
		| 'status'
		| 'dedupeResult'
		| 'matchedCanonicalId'
		| 'normalizedData'
		| 'qualityFlags'
		| 'extractedFacts'
		| 'sourceOnHold'
	>
): string[] {
	const data = record(item.normalizedData);
	const has = (key: string) => typeof data[key] === 'string' && !!data[key].trim();
	const flags = Array.isArray(item.qualityFlags) ? item.qualityFlags : [];
	const conflicts = record(item.extractedFacts).conflicts;
	const description = typeof data.description === 'string' ? stripHtml(data.description) : '';
	return [
		...new Set(
			[
				item.status === 'needs_info' && 'Waiting on info',
				item.sourceOnHold && onHold,
				// It cannot say which listing it changes until one is attached.
				item.dedupeResult === 'update' && !item.matchedCanonicalId
					? matchReasons.ambiguous
					: matchReasons[item.dedupeResult],
				item.coil === 'events' &&
					isDeadlinePast(String(data.end_date || data.start_date || '')) &&
					alreadyOver,
				...flags.map((flag) => flagReasons[String(record(flag).code)]),
				Array.isArray(conflicts) && conflicts.length > 0 && 'Details disagree',
				item.coil === 'events' &&
					!has('location_name') &&
					!has('location_address') &&
					'No place given',
				!description && 'No description'
			].filter((reason) => typeof reason === 'string')
		)
	];
}

export function importEntry(
	item: ImportCandidateListItem & { bulkEligible?: boolean }
): ReviewEntry {
	const data = record(item.normalizedData);
	const coil = item.coil === 'red_pages' ? 'redpages' : item.coil;
	const fields = mapCandidateToComparable(item.coil, data);
	const reasons = importReasons(item);
	// Only when a town came separately. Events already say where in one line.
	const town = fields.location_city
		? [fields.location_city, fields.location_state].filter(Boolean).join(', ')
		: '';
	const problem =
		['pending_review', 'needs_info'].includes(item.status) && !item.matchedCanonicalId
			? importIssue(item, fields)
			: undefined;
	const issue = problem && (shortIssues[problem] ?? problem.replace(/\.$/, ''));
	const title = [data.title, data.name].find((value) => typeof value === 'string' && value.trim());
	return {
		id: item.id,
		kind: 'source_candidates',
		coil,
		type: typeNames[coil],
		title: stripHtml(String(title ?? '')) || 'Untitled import',
		href: `/admin/sources/review/${item.id}`,
		imageUrl: typeof data.image_url === 'string' ? data.image_url : undefined,
		issue,
		note:
			item.status === 'needs_info' ||
			item.dedupeResult !== 'new' ||
			reasons[0] === alreadyOver ||
			reasons[0] === onHold ||
			reasons[0]?.endsWith('disagree')
				? reasons[0]
				: undefined,
		reasons,
		details: [
			// The type first: it is short, and a long source name would cut it off.
			typeNames[coil],
			fields.start_date && shortDate(String(fields.start_date)),
			fields.deadline && `Deadline ${shortDate(String(fields.deadline))}`,
			item.sourceName
		].filter((detail) => !!detail) as string[],
		at: item.importedAt.toISOString(),
		status: item.status,
		selectable: item.bulkEligible,
		facts: Object.keys(importFields).flatMap((key) => {
			if (['title', 'description', 'image_url'].includes(key) || fields[key] === false) return [];
			// One amount or range, unless the source also put it in its own words.
			const [, amount, end] = /^(amount|salary)_(min|max)$/.exec(key) ?? [];
			if (amount && !fields[`${amount}_description`]) {
				if (end === 'max') return [];
				const [min, max] = ['min', 'max'].map((part) => fields[`${amount}_${part}`]);
				return (
					fact(importFields[`${amount}_description`], money(min as number, max as number)) ?? []
				);
			}
			if (key === 'location_city' && town) return fact('Location', town) ?? [];
			if (key === 'location_state' && town) return [];
			if (key === 'region' && town.split(', ').includes(String(fields.region))) return [];
			return fact(fieldName(key, item.coil), fieldText(key, fields[key])) ?? [];
		}),
		html: reviewHtml(typeof data.description === 'string' ? data.description : undefined)
	};
}

/** Everything the import preview needs, in words, so no page has to read raw import data. */
export function importReview(
	detail: NonNullable<Awaited<ReturnType<typeof getCandidateReviewDetail>>>
) {
	const { candidate, canonical, mergePreview } = detail;
	const data = record(candidate.normalizedData);
	const has = (key: string) => typeof data[key] === 'string' && !!data[key].trim();
	const matches = detail.suggestedMatches.map(({ id, canonicalTitle }) => ({
		id,
		title: canonicalTitle
	}));
	if (canonical && !matches.some(({ id }) => id === canonical.id))
		matches.unshift({ id: canonical.id, title: canonical.canonicalTitle });
	const entry = importEntry(candidate);
	const listed = entry.reasons?.some((reason) => Object.values(matchReasons).includes(reason));
	return {
		entry,
		sourceId: candidate.sourceId,
		sourceName: candidate.sourceName,
		holdReason: candidate.sourceOnHold ? holdReason(candidate.sourceHoldReason) : undefined,
		sourceItemUrl: isUrlLike(candidate.sourceItemUrl) ? candidate.sourceItemUrl : null,
		notes: candidate.reviewNotes,
		match: candidate.dedupeResult,
		matchedId: candidate.matchedCanonicalId,
		/** The listing this import became or changed, once it was accepted. */
		listingHref:
			canonical && ['approved', 'auto_approved'].includes(candidate.status)
				? `/admin/${coilPaths[candidate.coil === 'red_pages' ? 'redpages' : candidate.coil]}/${canonical.publishedRecordId}`
				: null,
		matches,
		/** Said to be listed, but not found here: where a reviewer can look for it. */
		searchHref:
			listed && !matches.length
				? `/admin/${coilPaths[candidate.coil === 'red_pages' ? 'redpages' : candidate.coil]}?search=${encodeURIComponent(entry.title)}`
				: null,
		changes: mergePreview?.appliedFields.map(({ field, live, candidate: next }) => ({
			label: fieldName(field, candidate.coil),
			now: fieldText(field, live),
			next: fieldText(field, next)
		})),
		kept: mergePreview?.preservedFields.map(({ field }) => fieldName(field, candidate.coil)) ?? [],
		organization: has('organization_name') ? String(data.organization_name) : null,
		/** The directory entry staff linked it to. */
		organizationId: has('organization_id') ? String(data.organization_id) : null,
		/** Already in the directory, so publishing it again would make a second copy. */
		organizationListed: detail.suggestedOrganizations.some(({ reasons }) =>
			reasons.includes('Same name')
		),
		organizations: detail.suggestedOrganizations.map(({ organization, reasons }) => ({
			id: organization.id,
			name: organization.name,
			reasons
		})),
		venue:
			candidate.coil === 'events' && (has('location_name') || has('location_address'))
				? String(has('location_name') ? data.location_name : data.location_address)
				: null,
		venueId: has('venue_id') ? String(data.venue_id) : null,
		/** Different towns can each have a "Community Center". */
		venueListed: detail.suggestedVenues.some(
			({ reasons }) =>
				reasons.includes('Same venue name') &&
				(reasons.includes('Same city') || reasons.includes('Same address'))
		),
		venues: detail.suggestedVenues.map(({ venue, reasons }) => ({
			id: venue.id,
			name: venue.name,
			reasons
		})),
		technical: {
			normalized: candidate.normalizedData,
			raw: candidate.rawData,
			extractedFacts: candidate.extractedFacts,
			diagnostics: candidate.diagnostics,
			merge: mergePreview && {
				updates: mergePreview.appliedFields.map(({ field, reason }) => ({ field, reason })),
				kept: mergePreview.preservedFields.map(({ field, reason }) => ({ field, reason })),
				unchanged: mergePreview.unchangedFields.map(({ field, reason }) => ({ field, reason }))
			}
		}
	};
}
