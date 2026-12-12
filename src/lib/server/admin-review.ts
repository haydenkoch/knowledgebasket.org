import { asc, eq, sql } from 'drizzle-orm';
import { coilLabels, coilPaths, type BaseItem, type CoilKey } from '$lib/data/kb';
import { db } from '$lib/server/db';
import { organizationClaimRequests as claims, organizations } from '$lib/server/db/schema';
import { getEventsForAdmin } from '$lib/server/events';
import { getFundingForAdmin } from '$lib/server/funding';
import {
	getImportCandidatesForReview,
	type ImportCandidateListItem
} from '$lib/server/import-candidates';
import { getJobsForAdmin } from '$lib/server/jobs';
import { getBusinessesForAdmin } from '$lib/server/red-pages';
import { getSourceHealthSummary } from '$lib/server/sources';
import { getResourcesForAdmin } from '$lib/server/toolbox';
import { formatDisplayDate } from '$lib/utils/display';
import { stripHtml } from '$lib/utils/format';

type ContentPath = `/admin/${(typeof coilPaths)[CoilKey]}`;

type AdminReviewItem = {
	id: string;
	title: string;
	href:
		| `${ContentPath}/${string}`
		| `/admin/sources/review/${string}`
		| `/admin/organizations/${string}#claim-${string}`;
	detail: string;
	excerpt?: string;
	highPriority?: boolean;
};

type AdminQueueSection = {
	key: CoilKey | 'source_candidates' | 'claims';
	title: string;
	href: `${ContentPath}?status=pending` | '/admin/sources/review?status=open' | '/admin?tab=claims';
	count: number;
	items: AdminReviewItem[];
};

function submission(item: BaseItem, ...details: (string | undefined)[]): AdminReviewItem {
	return {
		id: item.id,
		title: item.title,
		href: `/admin/${coilPaths[item.coil]}/${item.id}`,
		detail: details.filter(Boolean).join(' — '),
		excerpt: item.description
			? stripHtml(item.description).replace(/\s+/g, ' ').trim().slice(0, 150)
			: undefined
	};
}

function deadline(value?: string) {
	return value ? `Deadline ${formatDisplayDate(value)}` : undefined;
}

function toCandidateItem(item: ImportCandidateListItem): AdminReviewItem {
	const data = item.normalizedData;
	const title =
		data &&
		typeof data === 'object' &&
		('title' in data ? data.title : 'name' in data ? data.name : null);
	const coil = item.coil === 'red_pages' ? 'redpages' : item.coil;
	return {
		id: item.id,
		title:
			typeof title === 'string' && title.trim() ? title : item.sourceItemId || 'Untitled import',
		href: `/admin/sources/review/${item.id}`,
		detail: [
			coilLabels[coil],
			item.sourceName,
			item.status === 'needs_info' && 'Needs info',
			item.dedupeResult !== 'new' && item.dedupeResult.replaceAll('_', ' '),
			item.matchedCanonicalTitle && `Match: ${item.matchedCanonicalTitle}`
		]
			.filter(Boolean)
			.join(' — '),
		highPriority: item.priority === 'high',
		excerpt: item.sourceAttribution || item.sourceItemUrl || undefined
	};
}

export async function getAdminQueueSnapshot(claimPage = 1) {
	const limit = 10;
	const pending = { status: 'pending', limit };
	const [events, funding, jobs, businesses, resources, imports, requests, health] =
		await Promise.all([
			getEventsForAdmin(pending),
			getFundingForAdmin(pending),
			getJobsForAdmin(pending),
			getBusinessesForAdmin(pending),
			getResourcesForAdmin(pending),
			getImportCandidatesForReview({ status: 'open', limit }),
			db
				.select({
					id: claims.id,
					organizationId: organizations.id,
					title: organizations.name,
					createdAt: claims.createdAt,
					total: sql<number>`count(*) over()::int`
				})
				.from(claims)
				.innerJoin(organizations, eq(claims.organizationId, organizations.id))
				.where(eq(claims.status, 'pending'))
				.orderBy(asc(claims.createdAt), asc(claims.id))
				.limit(limit)
				.offset((claimPage - 1) * limit),
			getSourceHealthSummary()
		]);

	function section(key: CoilKey, count: number, items: AdminReviewItem[]): AdminQueueSection {
		return {
			key,
			title: coilLabels[key],
			href: `/admin/${coilPaths[key]}?status=pending`,
			count,
			items
		};
	}

	const sections: AdminQueueSection[] = [
		{
			key: 'source_candidates',
			title: 'Imports',
			href: '/admin/sources/review?status=open',
			count: imports.total,
			items: imports.items.map(toCandidateItem)
		},
		section(
			'events',
			events.total,
			events.events.map((item) =>
				submission(
					item,
					item.organizationName || item.hostOrg,
					formatDisplayDate(item.startDate, undefined, ''),
					item.location
				)
			)
		),
		section(
			'funding',
			funding.total,
			funding.items.map((item) =>
				submission(
					item,
					item.funderName || item.organizationName,
					deadline(item.deadline),
					item.region
				)
			)
		),
		section(
			'jobs',
			jobs.total,
			jobs.items.map((item) =>
				submission(
					item,
					item.employerName || item.organizationName,
					deadline(item.applicationDeadline),
					item.location
				)
			)
		),
		section(
			'redpages',
			businesses.total,
			businesses.items.map((item) =>
				submission(
					item,
					item.serviceType,
					[item.city, item.state].filter(Boolean).join(', '),
					item.tribalAffiliation
				)
			)
		),
		section(
			'toolbox',
			resources.total,
			resources.items.map((item) =>
				submission(
					{ ...item, description: item.description ?? item.body },
					item.resourceType,
					item.sourceName,
					item.category
				)
			)
		),
		{
			key: 'claims',
			title: 'Organization claims',
			href: '/admin?tab=claims',
			count: requests[0]?.total ?? 0,
			items: requests.map((request) => ({
				id: request.id,
				title: request.title,
				detail: `Requested ${formatDisplayDate(request.createdAt)}`,
				href: `/admin/organizations/${request.organizationId}#claim-${request.id}`
			}))
		}
	];

	const { broken = 0, auth_required = 0, stale = 0 } = health.healthCounts;
	return { sections, sourceIssues: broken + auth_required + stale, limit };
}
