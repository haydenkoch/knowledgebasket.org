import { asc, eq, sql } from 'drizzle-orm';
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
	/** Where the rest of this kind is, when only the first few are shown. */
	href: `/admin?tab=${string}` | '/admin/sources/review';
	count: number;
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

/** How many items the inbox holds, in one small query for the sidebar. */
export async function getWaitingCount(isAdmin: boolean) {
	const waiting = [
		...[eventsTable, fundingTable, jobsTable, redPagesBusinesses, toolboxResources].map((table) =>
			db.$count(table, eq(table.status, 'pending'))
		),
		db.$count(importedCandidates, openImport),
		// Claims are decided on the organization page, which only site admins can open.
		...(isAdmin ? [db.$count(claims, eq(claims.status, 'pending'))] : [])
	];
	const [row] = await db.execute<{ total: number }>(
		sql`select (${sql.join(waiting, sql` + `)})::int as total`
	);
	return row.total;
}

/** The first few of every kind, or one page of a single kind. */
export async function getAdminQueueSnapshot(tab = 'all', page = 1) {
	const size = (key: string) =>
		tab === key ? { limit: REVIEW_PAGE_SIZE, page } : { limit: 5, page: 1 };
	const pending = (key: CoilKey) => ({ status: 'pending', ...size(key) });
	const claimPage = size('claims');
	const [events, funding, jobs, businesses, resources, imports, requests, checked] =
		await Promise.all([
			getEventsForAdmin(pending('events')),
			getFundingForAdmin(pending('funding')),
			getJobsForAdmin(pending('jobs')),
			getBusinessesForAdmin(pending('redpages')),
			getResourcesForAdmin(pending('toolbox')),
			getImportCandidatesForReview({ status: 'open', ...size('sources') }),
			db
				.select({
					id: claims.id,
					organizationId: organizations.id,
					title: organizations.name,
					requester: sql<string>`coalesce(nullif(trim(${user.name}), ''), ${user.email})`,
					createdAt: claims.createdAt,
					total: sql<number>`count(*) over()::int`
				})
				.from(claims)
				.innerJoin(organizations, eq(claims.organizationId, organizations.id))
				.innerJoin(user, eq(claims.requesterUserId, user.id))
				.where(eq(claims.status, 'pending'))
				.orderBy(asc(claims.createdAt), asc(claims.id))
				.limit(claimPage.limit)
				.offset((claimPage.page - 1) * claimPage.limit),
			db
				.select({
					status: sources.status,
					healthStatus: sources.healthStatus,
					enabled: sources.enabled,
					quarantined: sources.quarantined,
					ingestionMethod: sources.ingestionMethod
				})
				.from(sources)
		]);

	function section(key: CoilKey, count: number, items: ReviewEntry[]): AdminQueueSection {
		return { key, title: coilLabels[key], href: `/admin?tab=${key}`, count, items };
	}

	const sections: AdminQueueSection[] = [
		section(
			'events',
			events.total,
			events.events.map((item) =>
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
			funding.total,
			funding.items.map((item) =>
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
			jobs.total,
			jobs.items.map((item) =>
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
			businesses.total,
			businesses.items.map((item) =>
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
			resources.total,
			resources.items.map((item) =>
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
		{
			key: 'source_candidates',
			title: 'Imports',
			href: '/admin/sources/review',
			count: imports.total,
			items: imports.items.map(importEntry)
		},
		{
			key: 'claims',
			title: 'Organization claims',
			href: '/admin?tab=claims',
			count: requests[0]?.total ?? 0,
			items: requests.map((request) => ({
				id: request.id,
				kind: 'claims' as const,
				type: 'Organization claim',
				title: request.title,
				details: [`${request.requester} asked to manage it`],
				facts: [],
				at: request.createdAt.toISOString(),
				href: `/admin/organizations/${request.organizationId}#claim-${request.id}` as const
			}))
		}
	];

	// The same rule as the page this number opens.
	return { sections, sourceIssues: checked.filter((source) => sourceState(source).problem).length };
}
