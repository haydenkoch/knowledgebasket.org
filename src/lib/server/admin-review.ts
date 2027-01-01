import { asc, eq, sql, type SQL } from 'drizzle-orm';
import { shortDate } from '$lib/admin/labels';
import type { ReviewEntry } from '$lib/admin/review';
import { sourceState } from '$lib/admin/source-state';
import { coilLabels, type CoilKey } from '$lib/data/kb';
import { db } from '$lib/server/db';
import {
	events as eventsTable,
	funding as fundingTable,
	importedCandidates,
	jobs as jobsTable,
	organizationClaimRequests as claims,
	organizations,
	redPagesBusinesses,
	sources,
	toolboxResources,
	user
} from '$lib/server/db/schema';
import { getEventsForAdmin } from '$lib/server/events';
import { getFundingForAdmin } from '$lib/server/funding';
import { getImportCandidatesForReview, openImport } from '$lib/server/import-candidates';
import { getJobsForAdmin } from '$lib/server/jobs';
import { getBusinessesForAdmin } from '$lib/server/red-pages';
import { getResourcesForAdmin } from '$lib/server/toolbox';
import { listingIssue, publicationIssue } from '$lib/server/publication';
import { fact, importEntry, submissionEntry } from '$lib/server/review-entries';
import { formatDisplayDate, formatDisplayDateTime, formatDisplayValue } from '$lib/utils/display';
import { money } from '$lib/utils/format';

export const REVIEW_PAGE_SIZE = 25;

type AdminQueueSection = {
	key: ReviewEntry['kind'];
	title: string;
	/** This kind by itself. */
	href?: `/admin?tab=${string}` | `/admin/sources/review${'' | `?coil=${string}`}`;
	/** How many of this kind the chosen tab lists. */
	count: number;
	/** How many items this kind's own tab lists: for a type, its submissions and its imports. */
	waiting: number;
	/** How many of this kind are on earlier pages. */
	offset: number;
	items: ReviewEntry[];
};

function deadline(value?: string) {
	return value ? `Deadline ${formatDisplayDate(value)}` : undefined;
}

const day = (value?: string) => formatDisplayDate(value, undefined, '');
const time = (value?: string) => formatDisplayDateTime(value, undefined, '');
const isPast = ({ startDate, endDate }: { startDate?: string; endDate?: string }) =>
	new Date(endDate ?? startDate ?? '').getTime() < Date.now();
const words = (value?: string) => formatDisplayValue(value, { fallback: '' });

/** Every kind in the order the inbox lists them. Imports come last: there can be a thousand. */
const kinds = [
	'events',
	'funding',
	'jobs',
	'redpages',
	'toolbox',
	'claims',
	'source_candidates'
] as const satisfies ReviewEntry['kind'][];
type Kind = (typeof kinds)[number];

const isType = (kind: string): kind is CoilKey => kind in coilLabels;
/** The name imports are stored under for a type of listing. */
const importCoil = (type: CoilKey) => (type === 'redpages' ? 'red_pages' : type);

/** How many items of each kind wait, and how many of the imports are of each type, in one small query. */
async function getWaitingCounts(isAdmin: boolean) {
	const pending = (
		table:
			| typeof eventsTable
			| typeof fundingTable
			| typeof jobsTable
			| typeof redPagesBusinesses
			| typeof toolboxResources
			| typeof claims
	) => db.$count(table, eq(table.status, 'pending'));
	const waiting: Record<Kind, SQL> = {
		events: pending(eventsTable),
		funding: pending(fundingTable),
		jobs: pending(jobsTable),
		redpages: pending(redPagesBusinesses),
		toolbox: pending(toolboxResources),
		// Claims are decided on the organization page, which only site admins can open.
		claims: isAdmin ? pending(claims) : sql`0`,
		source_candidates: sql`select coalesce(sum(n), 0) from open_imports`
	};
	const [{ imports, ...counts }] = await db.execute<
		Record<Kind, number> & { imports: Partial<Record<string, number>> }
	>(
		sql`with open_imports as (
			select ${importedCandidates.coil} as coil, count(*)::int as n
			from ${importedCandidates} where ${openImport} group by 1
		)
		select ${sql.join(
			kinds.map((kind) => sql`(${waiting[kind]})::int as ${sql.identifier(kind)}`),
			sql`, `
		)}, (select coalesce(json_object_agg(coil, n), '{}') from open_imports) as imports`
	);
	return {
		counts: counts as Record<Kind, number>,
		importsOf: (type: CoilKey) => imports[importCoil(type)] ?? 0,
		/** Each item once: an import is counted as an import, not again under its type. */
		everything: kinds.reduce((sum, kind) => sum + counts[kind], 0)
	};
}

/** How many items the inbox holds, for the sidebar. */
export async function getWaitingCount(isAdmin: boolean) {
	return (await getWaitingCounts(isAdmin)).everything;
}

/**
 * One page of what waits: every kind one after the other, or only the kinds in a tab. The tab of a
 * type has its submissions and then its imports.
 */
export async function getAdminQueueSnapshot(tab = 'all', page = 1, isAdmin = false) {
	const { counts, importsOf, everything } = await getWaitingCounts(isAdmin);
	const type = isType(tab) ? tab : undefined;
	const countInTab = (kind: Kind) => {
		if (type && kind === 'source_candidates') return importsOf(type);
		const inTab =
			tab === 'all' ||
			(tab === 'submissions'
				? isType(kind)
				: kind === (tab === 'sources' ? 'source_candidates' : tab));
		return inTab ? counts[kind] : 0;
	};
	// The part of each kind that falls on this page.
	const start = (page - 1) * REVIEW_PAGE_SIZE;
	const parts = {} as Record<Kind, { count: number; offset: number; limit: number }>;
	let total = 0;
	for (const kind of kinds) {
		const count = countInTab(kind);
		const within = (place: number) => Math.min(count, Math.max(0, place - total));
		const offset = within(start);
		parts[kind] = { count, offset, limit: within(start + REVIEW_PAGE_SIZE) - offset };
		total += count;
	}
	async function load<T>(
		kind: Kind,
		list: (part: { offset: number; limit: number }) => PromiseLike<T[]>
	) {
		const { offset, limit } = parts[kind];
		return limit ? list({ offset, limit }) : [];
	}
	const status = 'pending';
	const [events, funding, jobs, businesses, resources, imports, requests, checked] =
		await Promise.all([
			load('events', async (part) => (await getEventsForAdmin({ status, ...part })).events),
			load('funding', async (part) => (await getFundingForAdmin({ status, ...part })).items),
			load('jobs', async (part) => (await getJobsForAdmin({ status, ...part })).items),
			load('redpages', async (part) => (await getBusinessesForAdmin({ status, ...part })).items),
			load('toolbox', async (part) => (await getResourcesForAdmin({ status, ...part })).items),
			load(
				'source_candidates',
				async (part) =>
					(
						await getImportCandidatesForReview({
							status: 'open',
							coil: type && importCoil(type),
							...part
						})
					).items
			),
			load('claims', ({ limit, offset }) =>
				db
					.select({
						id: claims.id,
						organizationId: organizations.id,
						title: organizations.name,
						requester: sql<string>`coalesce(nullif(trim(${user.name}), ''), ${user.email})`,
						createdAt: claims.createdAt
					})
					.from(claims)
					.innerJoin(organizations, eq(claims.organizationId, organizations.id))
					.innerJoin(user, eq(claims.requesterUserId, user.id))
					.where(eq(claims.status, 'pending'))
					.orderBy(asc(claims.createdAt), asc(claims.id))
					.limit(limit)
					.offset(offset)
			),
			db
				.select({
					status: sources.status,
					healthStatus: sources.healthStatus,
					enabled: sources.enabled,
					quarantined: sources.quarantined,
					ingestionMethod: sources.ingestionMethod,
					adapterType: sources.adapterType
				})
				.from(sources)
		]);

	function section(
		key: Kind,
		items: ReviewEntry[],
		title = coilLabels[key as CoilKey],
		// The chosen tab needs no way to itself.
		href: AdminQueueSection['href'] = key === tab ? undefined : `/admin?tab=${key}`
	): AdminQueueSection {
		const { count, offset } = parts[key];
		const waiting = counts[key] + (isType(key) ? importsOf(key) : 0);
		return { key, title, href, count, waiting, offset, items };
	}

	const sections: AdminQueueSection[] = [
		section(
			'events',
			events.map((item) =>
				submissionEntry(
					item,
					publicationIssue({ ...item, kind: 'events' }),
					[
						item.startDate && shortDate(item.startDate),
						item.location,
						item.organizationName || item.hostOrg
					],
					[
						fact('Starts', time(item.startDate) + (isPast(item) ? ' (already passed)' : '')),
						fact('Ends', time(item.endDate)),
						fact('Location', item.location),
						fact('Address', item.address),
						fact('Organization', item.organizationName || item.hostOrg),
						fact('Type', formatDisplayValue(item.types ?? item.type, { fallback: '' })),
						fact('Cost', item.cost),
						fact('Registration', item.registrationUrl),
						fact('Link', item.eventUrl)
					]
				)
			)
		),
		section(
			'funding',
			funding.map((item) =>
				submissionEntry(
					item,
					listingIssue({ ...item, kind: 'funding' }),
					[deadline(item.deadline), item.funderName || item.organizationName, item.region],
					[
						fact('Deadline', day(item.deadline)),
						fact('Funder', item.funderName || item.organizationName),
						fact('Amount', item.amountDescription || money(item.amountMin, item.amountMax)),
						fact(
							'Type',
							formatDisplayValue(item.fundingType, { key: 'fundingType', fallback: '' })
						),
						fact('Region', item.region),
						fact('Application', item.applyUrl)
					]
				)
			)
		),
		section(
			'jobs',
			jobs.map((item) =>
				submissionEntry(
					item,
					listingIssue({ ...item, kind: 'jobs' }),
					[
						deadline(item.applicationDeadline),
						item.employerName || item.organizationName,
						item.location
					],
					[
						fact('Deadline', day(item.applicationDeadline)),
						fact('Employer', item.employerName || item.organizationName),
						fact('Location', item.location),
						fact('Type', formatDisplayValue(item.jobType, { key: 'jobType', fallback: '' })),
						fact(
							'Pay',
							item.compensationDescription || money(item.compensationMin, item.compensationMax)
						),
						fact('Application', item.applyUrl)
					]
				)
			)
		),
		section(
			'redpages',
			businesses.map((item) =>
				submissionEntry(
					item,
					listingIssue({ ...item, kind: 'red-pages' }),
					[
						words(item.serviceType),
						[item.city, item.state].filter(Boolean).join(', '),
						item.tribalAffiliation
					],
					[
						fact('Service', words(item.serviceType)),
						fact('Location', [item.city, item.state].filter(Boolean).join(', ')),
						fact('Tribal affiliation', item.tribalAffiliation),
						fact('Website', item.website),
						fact('Phone', item.phone),
						fact('Email', item.email)
					]
				)
			)
		),
		section(
			'toolbox',
			resources.map((item) =>
				submissionEntry(
					{ ...item, description: item.description ?? item.body },
					listingIssue({ ...item, kind: 'toolbox' }),
					[words(item.resourceType), item.sourceName, words(item.category)],
					[
						fact('Type', words(item.resourceType)),
						fact('Publisher', item.sourceName),
						fact('Topic', words(item.category)),
						fact('Link', item.externalUrl),
						fact('File', item.fileUrl)
					]
				)
			)
		),
		section(
			'claims',
			requests.map((request) => ({
				id: request.id,
				kind: 'claims' as const,
				type: 'Organization claim',
				title: request.title,
				details: [`${request.requester} asked to manage it`],
				facts: [],
				at: request.createdAt.toISOString(),
				href: `/admin/organizations/${request.organizationId}#claim-${request.id}` as const
			})),
			'Organization claims'
		),
		section(
			'source_candidates',
			imports.map(importEntry),
			'Imports',
			type ? `/admin/sources/review?coil=${importCoil(type)}` : '/admin/sources/review'
		)
	];

	// The same rule as the page this number opens.
	const sourceIssues = checked.filter((source) => sourceState(source).problem).length;
	return { sections, total, everything, sourceIssues };
}
