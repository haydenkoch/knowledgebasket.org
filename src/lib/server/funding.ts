import { pageTotal } from '$lib/server/page-total';
import { revisionGuard, type ExpectedRevision } from '$lib/server/edit-revision';
import { requirePublishable, listingIssue } from '$lib/server/publication';
import { notifyDecision } from '$lib/server/submission-updates';
/**
 * Funding data layer: CRUD and moderation.
 */
import { eq, desc, asc, ilike, or, and, sql, notInArray, inArray } from 'drizzle-orm';
import { linkedOrganization, matchesWords } from '$lib/server/search-fold';
import { db, type DbExecutor } from '$lib/server/db';
import { funding as fundingTable, organizations, user as userTable } from '$lib/server/db/schema';
import { sanitizeRichTextHtml } from '$lib/server/sanitize-rich-text';
import { resolveAbsoluteUrl } from '$lib/config/public-assets';
import type { FundingItem } from '$lib/data/kb';
import { buildModerationFields } from '$lib/server/admin-content';
import { toPublicItem } from '$lib/server/public-item';
import {
	asOfNow,
	deadlineCutoffSql,
	fundingStatusNow,
	fundingStillOpen,
	statusLifecycleFields
} from '$lib/server/content-expiry';
import { isDeadlinePast } from '$lib/utils/deadline';
import { normalizeFundingApplicationStatus } from '$lib/utils/funding-status';
import { containsPattern } from '$lib/server/admin-content';

export type FundingRow = typeof fundingTable.$inferSelect;
export type FundingInsert = typeof fundingTable.$inferInsert;

function rowToItem(
	row: FundingRow,
	extra?: {
		organizationName?: string;
		organizationSlug?: string;
		submitterName?: string;
		submitterEmail?: string;
	}
): FundingItem {
	const imageUrl = resolveAbsoluteUrl(row.imageUrl) ?? undefined;
	const imageUrls = Array.isArray(row.imageUrls)
		? (row.imageUrls as string[]).map((url) => resolveAbsoluteUrl(url) ?? url)
		: [];

	return {
		id: row.id,
		slug: row.slug,
		title: row.title,
		description: sanitizeRichTextHtml(row.description ?? undefined),
		coil: 'funding',
		funderName: row.funderName ?? undefined,
		organizationId: row.organizationId ?? undefined,
		organizationName: extra?.organizationName ?? undefined,
		organizationSlug: extra?.organizationSlug ?? undefined,
		fundingType: row.fundingType ?? undefined,
		fundingTypes: row.fundingTypes ?? undefined,
		eligibilityType: row.eligibilityType ?? undefined,
		eligibilityTypes: row.eligibilityTypes ?? undefined,
		focusAreas: row.focusAreas ?? undefined,
		tags: row.tags ?? undefined,
		applicationStatus: normalizeFundingApplicationStatus(row.applicationStatus),
		openDate: row.openDate?.toISOString() ?? undefined,
		deadline: row.deadline?.toISOString() ?? undefined,
		awardDate: row.awardDate?.toISOString() ?? undefined,
		fundingCycleNotes: row.fundingCycleNotes ?? undefined,
		isRecurring: row.isRecurring ?? undefined,
		recurringSchedule: row.recurringSchedule ?? undefined,
		amountMin: row.amountMin,
		amountMax: row.amountMax,
		amountDescription: row.amountDescription ?? undefined,
		fundingTerm: row.fundingTerm ?? undefined,
		matchRequired: row.matchRequired ?? undefined,
		matchRequirements: row.matchRequirements ?? undefined,
		eligibleCosts: row.eligibleCosts ?? undefined,
		region: row.region ?? undefined,
		geographicRestrictions: row.geographicRestrictions ?? undefined,
		applyUrl: row.applyUrl ?? undefined,
		contactEmail: row.contactEmail ?? undefined,
		contactName: row.contactName ?? undefined,
		contactPhone: row.contactPhone ?? undefined,
		imageUrl,
		imageUrls,
		status: row.status,
		source: row.source,
		featured: row.featured ?? undefined,
		unlisted: row.unlisted ?? undefined,
		createdAt: row.createdAt?.toISOString() ?? undefined,
		updatedAt: row.updatedAt?.toISOString() ?? undefined,
		publishedAt: row.publishedAt?.toISOString() ?? undefined,
		closedAt: row.closedAt?.toISOString() ?? undefined,
		rejectedAt: row.rejectedAt?.toISOString() ?? undefined,
		rejectionReason: row.rejectionReason ?? undefined,
		adminNotes: row.adminNotes ?? undefined,
		submittedById: row.submittedById ?? undefined,
		submitterName: extra?.submitterName ?? undefined,
		submitterEmail: extra?.submitterEmail ?? undefined,
		reviewedById: row.reviewedById ?? undefined
	};
}

/** Item shape safe to send to public pages: moderation and submitter fields removed. */
export function publicRowToItem(
	...args: Parameters<typeof rowToItem>
): ReturnType<typeof rowToItem> {
	const item = toPublicItem(rowToItem(...args));
	// A previous round's deadline does not close a rolling program.
	if (item.applicationStatus === 'rolling' && isDeadlinePast(item.deadline)) {
		item.deadline = undefined;
	}
	return item;
}

// ── Slug helpers ──────────────────────────────────────────

function slugify(title: string): string {
	return (
		title
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '') || 'funding'
	);
}

async function uniqueSlug(base: string): Promise<string> {
	let slug = base.slice(0, 100);
	let n = 0;
	while (true) {
		const existing = await db
			.select({ id: fundingTable.id })
			.from(fundingTable)
			.where(eq(fundingTable.slug, slug))
			.limit(1);
		if (existing.length === 0) return slug;
		n += 1;
		slug = `${base.slice(0, 90)}-${n}`;
	}
}

// ── Public queries ────────────────────────────────────────

const publicFunding = and(
	eq(fundingTable.status, 'published'),
	sql`${fundingTable.unlisted} is not true`,
	fundingStillOpen
)!;

// A listing still open after its deadline is a rolling program showing a round
// that already ended. That date must not sort it ahead of real upcoming deadlines.
const upcomingDeadline = sql<Date | null>`(case when ${deadlineCutoffSql(fundingTable.deadline)} > now() then ${fundingTable.deadline} end)`;

export async function getPublishedFunding(ids?: string[]): Promise<FundingItem[]> {
	const rows = await db
		.select()
		.from(fundingTable)
		.where(and(publicFunding, ids && inArray(fundingTable.id, ids)))
		.orderBy(asc(upcomingDeadline));
	return rows.map((r) => publicRowToItem(r));
}

export async function queryFundingForHomepage(opts: {
	limit: number;
	sortBy: string;
	sortDir: 'asc' | 'desc';
	futureOnly: boolean;
	excludedIds?: string[];
	searchQuery?: string;
}): Promise<FundingItem[]> {
	const conditions = [publicFunding];
	if (opts.excludedIds?.length) conditions.push(notInArray(fundingTable.id, opts.excludedIds));
	if (opts.searchQuery?.trim()) {
		const query = containsPattern(opts.searchQuery.trim());
		conditions.push(
			or(
				ilike(fundingTable.title, query),
				ilike(fundingTable.description, query),
				ilike(fundingTable.funderName, query),
				ilike(fundingTable.region, query),
				ilike(fundingTable.eligibilityType, query)
			)!
		);
	}

	const sortCol =
		opts.sortBy === 'deadline'
			? upcomingDeadline
			: opts.sortBy === 'title'
				? fundingTable.title
				: fundingTable.publishedAt;
	const order = opts.sortDir === 'asc' ? asc(sortCol) : sql`${sortCol} desc nulls last`;

	const rows = await db
		.select()
		.from(fundingTable)
		.where(and(...conditions))
		.orderBy(order, desc(fundingTable.updatedAt))
		.limit(opts.limit);
	return rows.map((r) => publicRowToItem(r));
}

export async function getFundingBySlug(slug: string): Promise<FundingItem | null> {
	const rows = await db
		.select({
			funding: fundingTable,
			statusNow: fundingStatusNow,
			orgName: organizations.name,
			orgSlug: organizations.slug
		})
		.from(fundingTable)
		.leftJoin(organizations, eq(fundingTable.organizationId, organizations.id))
		.where(eq(fundingTable.slug, slug))
		.limit(1);
	const r = rows[0];
	if (!r) return null;
	// Old links stay readable with the same status the next sweep will persist.
	r.funding = asOfNow(r.funding, r.statusNow);
	return publicRowToItem(r.funding, {
		organizationName: r.orgName ?? undefined,
		organizationSlug: r.orgSlug ?? undefined
	});
}

export async function getFundingById(id: string): Promise<FundingItem | null> {
	const [row] = await db
		.select({
			funding: fundingTable,
			statusNow: fundingStatusNow,
			orgName: organizations.name,
			orgSlug: organizations.slug,
			submitterName: userTable.name,
			submitterEmail: userTable.email
		})
		.from(fundingTable)
		.leftJoin(organizations, eq(fundingTable.organizationId, organizations.id))
		.leftJoin(userTable, eq(fundingTable.submittedById, userTable.id))
		.where(eq(fundingTable.id, id))
		.limit(1);
	if (!row) return null;
	return rowToItem(asOfNow(row.funding, row.statusNow), {
		organizationName: row.orgName ?? undefined,
		organizationSlug: row.orgSlug ?? undefined,
		submitterName: row.submitterName ?? undefined,
		submitterEmail: row.submitterEmail ?? undefined
	});
}

export async function getFundingByOrganizationId(orgId: string): Promise<FundingItem[]> {
	const rows = await db
		.select()
		.from(fundingTable)
		.where(and(eq(fundingTable.organizationId, orgId), publicFunding))
		.orderBy(asc(upcomingDeadline));
	return rows.map((r) => publicRowToItem(r));
}

// ── Admin queries ─────────────────────────────────────────

export async function getFundingForAdmin(opts: {
	status?: string;
	search?: string;
	page?: number;
	limit?: number;
	/** Where to start, when that is not at the top of a page. */
	offset?: number;
	sort?: 'updated' | 'deadline' | 'title';
	order?: 'asc' | 'desc';
}): Promise<{ items: FundingItem[]; total: number }> {
	const page = opts.page ?? 1;
	const limit = opts.limit ?? 25;
	const offset = opts.offset ?? (page - 1) * limit;

	const conditions = [];
	if (opts.status && opts.status !== 'all') {
		conditions.push(eq(fundingStatusNow, opts.status));
	}
	if (opts.search) {
		conditions.push(
			matchesWords(opts.search, [
				fundingTable.title,
				fundingTable.funderName,
				linkedOrganization(fundingTable.organizationId)
			])!
		);
	}

	const where = conditions.length > 0 ? and(...conditions) : undefined;

	const orderColumn =
		opts.sort === 'title'
			? fundingTable.title
			: opts.sort === 'deadline'
				? fundingTable.deadline
				: fundingTable.updatedAt;
	const orderByClause = (opts.order ?? 'desc') === 'asc' ? asc(orderColumn) : desc(orderColumn);

	const rows = await db
		.select({
			funding: fundingTable,
			statusNow: fundingStatusNow,
			orgName: organizations.name,
			submitterName: userTable.name,
			submitterEmail: userTable.email
		})
		.from(fundingTable)
		.leftJoin(organizations, eq(fundingTable.organizationId, organizations.id))
		.leftJoin(userTable, eq(fundingTable.submittedById, userTable.id))
		.where(where)
		// The id tiebreaker keeps rows with equal sort values on one page each.
		.orderBy(
			orderByClause,
			(opts.order ?? 'desc') === 'asc' ? asc(fundingTable.id) : desc(fundingTable.id)
		)
		.limit(limit)
		.offset(offset);
	const total = await pageTotal(rows.length, limit, offset, () => db.$count(fundingTable, where));

	const items = rows.map((r) =>
		rowToItem(asOfNow(r.funding, r.statusNow), {
			organizationName: r.orgName ?? undefined,
			submitterName: r.submitterName ?? undefined,
			submitterEmail: r.submitterEmail ?? undefined
		})
	);
	return { items, total };
}

export async function getFundingStatusCounts(): Promise<Record<string, number>> {
	const rows = await db
		.select({ status: fundingStatusNow, count: sql<number>`count(*)::int` })
		.from(fundingTable)
		.groupBy(sql`1`);
	const counts: Record<string, number> = {};
	for (const row of rows) counts[row.status] = row.count;
	return counts;
}

// ── Create / Update / Delete ──────────────────────────────

export async function createFunding(
	data: Omit<FundingInsert, 'id' | 'slug' | 'createdAt' | 'updatedAt'>,
	database: DbExecutor = db
): Promise<FundingRow> {
	const slug = await uniqueSlug(slugify(data.title));
	const description = sanitizeRichTextHtml(data.description ?? undefined) ?? null;
	const [row] = await database
		.insert(fundingTable)
		.values({
			...data,
			slug,
			description,
			applicationStatus: normalizeFundingApplicationStatus(data.applicationStatus)
		})
		.returning();
	if (!row) throw new Error('Insert did not return row');
	return row;
}

export async function updateFunding(
	id: string,
	data: Partial<Omit<FundingInsert, 'id' | 'createdAt'>>,
	database: DbExecutor = db,
	/** Save only if the row still has this status (and the revision the form loaded), so a stale form cannot undo a newer change. */
	expected?: string | ExpectedRevision
): Promise<FundingRow | null> {
	const nextData = {
		...data,
		...statusLifecycleFields(fundingTable, data.status, data.publishedAt)
	};
	if (nextData.applicationStatus !== undefined) {
		nextData.applicationStatus = normalizeFundingApplicationStatus(nextData.applicationStatus);
	}
	if ('description' in nextData) {
		nextData.description = sanitizeRichTextHtml(nextData.description ?? undefined) ?? null;
	}

	const [row] = await database
		.update(fundingTable)
		.set(nextData)
		.where(
			and(
				eq(fundingTable.id, id),
				revisionGuard(fundingStatusNow, fundingTable.updatedAt, expected)
			)
		)
		.returning();
	if (!row) return null;
	return row;
}

export async function deleteFunding(id: string): Promise<boolean> {
	const result = await db.delete(fundingTable).where(eq(fundingTable.id, id)).returning();
	return result.length > 0;
}

// ── Moderation ────────────────────────────────────────────

export async function approveFunding(
	id: string,
	reviewerId: string,
	pendingOnly = false
): Promise<FundingRow | null> {
	const current = await getFundingById(id);
	if (!current || (pendingOnly && current.status !== 'pending')) return null;
	requirePublishable({ ...current, kind: 'funding' }, listingIssue);
	const saved = await updateFunding(
		id,
		buildModerationFields(current, {
			status: 'published',
			reviewerId
		}),
		undefined,
		current.status
	);
	if (saved) await notifyDecision(current, 'published');
	return saved;
}

export async function rejectFunding(
	id: string,
	reviewerId: string,
	reason?: string
): Promise<FundingRow | null> {
	const current = await getFundingById(id);
	// Only a submission awaiting review can be rejected.
	if (current?.status !== 'pending') return null;
	const saved = await updateFunding(
		id,
		buildModerationFields(current, {
			status: 'rejected',
			reviewerId,
			rejectionReason: reason
		}),
		undefined,
		current.status
	);
	if (saved) await notifyDecision(current, 'rejected');
	return saved;
}

export async function bulkRejectFunding(
	ids: string[],
	reviewerId: string,
	reason?: string
): Promise<number> {
	let count = 0;
	for (const id of ids) {
		const result = await rejectFunding(id, reviewerId, reason);
		if (result) count++;
	}
	return count;
}

export async function bulkDeleteFunding(ids: string[]): Promise<number> {
	let count = 0;
	for (const id of ids) {
		const result = await deleteFunding(id);
		if (result) count++;
	}
	return count;
}
