import { pageTotal } from '$lib/server/page-total';
import { revisionGuard, type ExpectedRevision } from '$lib/server/edit-revision';
import { requirePublishable, listingIssue } from '$lib/server/publication';
import { notifyDecision } from '$lib/server/submission-updates';
/**
 * Toolbox (Resources) data layer: CRUD and moderation.
 * Supports both hosted content (articles/guides) and external links.
 */
import { eq, desc, asc, ilike, or, and, sql, notInArray, inArray } from 'drizzle-orm';
import { linkedOrganization, matchesWords } from '$lib/server/search-fold';
import { db, type DbExecutor } from '$lib/server/db';
import {
	toolboxResources as tbTable,
	organizations,
	user as userTable
} from '$lib/server/db/schema';
import { sanitizeRichTextHtml } from '$lib/server/sanitize-rich-text';
import { resolveAbsoluteUrl } from '$lib/config/public-assets';
import type { ToolboxItem } from '$lib/data/kb';
import { buildModerationFields, containsPattern } from '$lib/server/admin-content';
import { toPublicItem } from '$lib/server/public-item';

export type ToolboxRow = typeof tbTable.$inferSelect;
export type ToolboxInsert = typeof tbTable.$inferInsert;

function rowToItem(
	row: ToolboxRow,
	extra?: {
		organizationName?: string;
		organizationSlug?: string;
		submitterName?: string;
		submitterEmail?: string;
	}
): ToolboxItem {
	const imageUrl = resolveAbsoluteUrl(row.imageUrl) ?? undefined;
	const imageUrls = Array.isArray(row.imageUrls)
		? (row.imageUrls as string[]).map((url) => resolveAbsoluteUrl(url) ?? url)
		: [];

	return {
		id: row.id,
		slug: row.slug,
		title: row.title,
		description: sanitizeRichTextHtml(row.description ?? undefined),
		body: sanitizeRichTextHtml(row.body ?? undefined),
		coil: 'toolbox',
		sourceName: row.sourceName ?? undefined,
		organizationId: row.organizationId ?? undefined,
		organizationName: extra?.organizationName ?? undefined,
		organizationSlug: extra?.organizationSlug ?? undefined,
		resourceType: row.resourceType,
		mediaType: row.mediaType ?? undefined,
		category: row.category ?? undefined,
		categories: row.categories ?? undefined,
		tags: row.tags ?? undefined,
		contentMode: row.contentMode,
		externalUrl: row.externalUrl ?? undefined,
		fileUrl: row.fileUrl ?? undefined,
		imageUrl,
		imageUrls,
		author: row.author ?? undefined,
		publishDate: row.publishDate?.toISOString() ?? undefined,
		lastReviewedAt: row.lastReviewedAt?.toISOString() ?? undefined,
		status: row.status,
		source: row.source,
		featured: row.featured ?? undefined,
		unlisted: row.unlisted ?? undefined,
		createdAt: row.createdAt?.toISOString() ?? undefined,
		updatedAt: row.updatedAt?.toISOString() ?? undefined,
		publishedAt: row.publishedAt?.toISOString() ?? undefined,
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
	return toPublicItem(rowToItem(...args));
}

// ── Slug helpers ──────────────────────────────────────────

function slugify(title: string): string {
	return (
		title
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '') || 'resource'
	);
}

async function uniqueSlug(base: string): Promise<string> {
	let slug = base.slice(0, 100);
	let n = 0;
	while (true) {
		const existing = await db
			.select({ id: tbTable.id })
			.from(tbTable)
			.where(eq(tbTable.slug, slug))
			.limit(1);
		if (existing.length === 0) return slug;
		n += 1;
		slug = `${base.slice(0, 90)}-${n}`;
	}
}

// ── Public queries ────────────────────────────────────────

const publicResource = and(eq(tbTable.status, 'published'), sql`${tbTable.unlisted} is not true`)!;

export async function getPublishedResources(ids?: string[]): Promise<ToolboxItem[]> {
	const rows = await db
		.select()
		.from(tbTable)
		.where(and(publicResource, ids && inArray(tbTable.id, ids)))
		.orderBy(sql`coalesce(${tbTable.publishedAt}, ${tbTable.createdAt}) desc`);
	return rows.map((r) => publicRowToItem(r));
}

export async function queryResourcesForHomepage(opts: {
	limit: number;
	sortBy: string;
	sortDir: 'asc' | 'desc';
	excludedIds?: string[];
	searchQuery?: string;
}): Promise<ToolboxItem[]> {
	const conditions = [publicResource];
	if (opts.excludedIds?.length) conditions.push(notInArray(tbTable.id, opts.excludedIds));
	if (opts.searchQuery?.trim()) {
		const query = containsPattern(opts.searchQuery.trim());
		conditions.push(
			or(
				ilike(tbTable.title, query),
				ilike(tbTable.description, query),
				ilike(tbTable.sourceName, query),
				ilike(tbTable.category, query),
				ilike(tbTable.mediaType, query)
			)!
		);
	}

	const sortCol = opts.sortBy === 'title' ? tbTable.title : tbTable.publishedAt;
	// Newest-first must not start with rows that have no date at all.
	const order = opts.sortDir === 'asc' ? asc(sortCol) : sql`${sortCol} desc nulls last`;

	const rows = await db
		.select()
		.from(tbTable)
		.where(and(...conditions))
		.orderBy(order)
		.limit(opts.limit);
	return rows.map((r) => publicRowToItem(r));
}

export async function getResourceBySlug(slug: string): Promise<ToolboxItem | null> {
	const rows = await db
		.select({
			resource: tbTable,
			orgName: organizations.name,
			orgSlug: organizations.slug
		})
		.from(tbTable)
		.leftJoin(organizations, eq(tbTable.organizationId, organizations.id))
		.where(eq(tbTable.slug, slug))
		.limit(1);
	const r = rows[0];
	if (!r) return null;
	return publicRowToItem(r.resource, {
		organizationName: r.orgName ?? undefined,
		organizationSlug: r.orgSlug ?? undefined
	});
}

export async function getResourceById(id: string): Promise<ToolboxItem | null> {
	const [row] = await db
		.select({
			resource: tbTable,
			orgName: organizations.name,
			orgSlug: organizations.slug,
			submitterName: userTable.name,
			submitterEmail: userTable.email
		})
		.from(tbTable)
		.leftJoin(organizations, eq(tbTable.organizationId, organizations.id))
		.leftJoin(userTable, eq(tbTable.submittedById, userTable.id))
		.where(eq(tbTable.id, id))
		.limit(1);
	if (!row) return null;
	return rowToItem(row.resource, {
		organizationName: row.orgName ?? undefined,
		organizationSlug: row.orgSlug ?? undefined,
		submitterName: row.submitterName ?? undefined,
		submitterEmail: row.submitterEmail ?? undefined
	});
}

export async function getResourcesByOrganizationId(orgId: string): Promise<ToolboxItem[]> {
	const rows = await db
		.select()
		.from(tbTable)
		.where(and(eq(tbTable.organizationId, orgId), publicResource))
		.orderBy(sql`coalesce(${tbTable.publishedAt}, ${tbTable.createdAt}) desc`);
	return rows.map((r) => publicRowToItem(r));
}

export async function getResourcesByOrganizationIdForWorkspace(
	orgId: string
): Promise<ToolboxItem[]> {
	const rows = await db
		.select()
		.from(tbTable)
		.where(eq(tbTable.organizationId, orgId))
		.orderBy(desc(tbTable.updatedAt));
	// Organization editors are not site moderators, so moderation fields stay out.
	return rows.map((row) => publicRowToItem(row));
}

// ── Admin queries ─────────────────────────────────────────

export async function getResourcesForAdmin(opts: {
	status?: string;
	search?: string;
	page?: number;
	limit?: number;
	/** Where to start, when that is not at the top of a page. */
	offset?: number;
	sort?: 'updated' | 'title';
	order?: 'asc' | 'desc';
}): Promise<{ items: ToolboxItem[]; total: number }> {
	const page = opts.page ?? 1;
	const limit = opts.limit ?? 25;
	const offset = opts.offset ?? (page - 1) * limit;

	const conditions = [];
	if (opts.status && opts.status !== 'all') {
		conditions.push(eq(tbTable.status, opts.status));
	}
	if (opts.search) {
		conditions.push(
			matchesWords(opts.search, [
				tbTable.title,
				tbTable.sourceName,
				linkedOrganization(tbTable.organizationId)
			])!
		);
	}

	const where = conditions.length > 0 ? and(...conditions) : undefined;

	const orderColumn = opts.sort === 'title' ? tbTable.title : tbTable.updatedAt;
	const orderByClause = (opts.order ?? 'desc') === 'asc' ? asc(orderColumn) : desc(orderColumn);

	const rows = await db
		.select({
			resource: tbTable,
			orgName: organizations.name,
			submitterName: userTable.name,
			submitterEmail: userTable.email
		})
		.from(tbTable)
		.leftJoin(organizations, eq(tbTable.organizationId, organizations.id))
		.leftJoin(userTable, eq(tbTable.submittedById, userTable.id))
		.where(where)
		// The id tiebreaker keeps rows with equal sort values on one page each.
		.orderBy(orderByClause, (opts.order ?? 'desc') === 'asc' ? asc(tbTable.id) : desc(tbTable.id))
		.limit(limit)
		.offset(offset);
	const total = await pageTotal(rows.length, limit, offset, () => db.$count(tbTable, where));

	const items = rows.map((r) =>
		rowToItem(r.resource, {
			organizationName: r.orgName ?? undefined,
			submitterName: r.submitterName ?? undefined,
			submitterEmail: r.submitterEmail ?? undefined
		})
	);
	return { items, total };
}

export async function getResourceStatusCounts(): Promise<Record<string, number>> {
	const rows = await db
		.select({ status: tbTable.status, count: sql<number>`count(*)::int` })
		.from(tbTable)
		.groupBy(tbTable.status);
	const counts: Record<string, number> = {};
	for (const row of rows) counts[row.status] = row.count;
	return counts;
}

// ── Create / Update / Delete ──────────────────────────────

export async function createResource(
	data: Omit<ToolboxInsert, 'id' | 'slug' | 'createdAt' | 'updatedAt'>,
	database: DbExecutor = db
): Promise<ToolboxRow> {
	const slug = await uniqueSlug(slugify(data.title));
	const description = sanitizeRichTextHtml(data.description ?? undefined) ?? null;
	const body = sanitizeRichTextHtml(data.body ?? undefined) ?? null;
	const [row] = await database
		.insert(tbTable)
		.values({ ...data, slug, description, body })
		.returning();
	if (!row) throw new Error('Insert did not return row');
	return row;
}

export async function updateResource(
	id: string,
	data: Partial<Omit<ToolboxInsert, 'id' | 'createdAt'>>,
	database: DbExecutor = db,
	expected?: string | ExpectedRevision
): Promise<ToolboxRow | null> {
	const nextData = { ...data };
	if ('description' in nextData) {
		nextData.description = sanitizeRichTextHtml(nextData.description ?? undefined) ?? null;
	}
	if ('body' in nextData) {
		nextData.body = sanitizeRichTextHtml(nextData.body ?? undefined) ?? null;
	}

	const [row] = await database
		.update(tbTable)
		.set(nextData)
		.where(and(eq(tbTable.id, id), revisionGuard(tbTable.status, tbTable.updatedAt, expected)))
		.returning();
	if (!row) return null;
	return row;
}

export async function deleteResource(id: string): Promise<boolean> {
	const result = await db.delete(tbTable).where(eq(tbTable.id, id)).returning();
	return result.length > 0;
}

// ── Moderation ────────────────────────────────────────────

export async function approveResource(
	id: string,
	reviewerId: string,
	pendingOnly = false
): Promise<ToolboxRow | null> {
	const current = await getResourceById(id);
	if (!current || (pendingOnly && current.status !== 'pending')) return null;
	requirePublishable({ ...current, kind: 'toolbox' }, listingIssue);
	const saved = await updateResource(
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

export async function rejectResource(
	id: string,
	reviewerId: string,
	reason?: string
): Promise<ToolboxRow | null> {
	const current = await getResourceById(id);
	// Only a submission awaiting review can be rejected.
	if (current?.status !== 'pending') return null;
	const saved = await updateResource(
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

export async function bulkRejectResources(
	ids: string[],
	reviewerId: string,
	reason?: string
): Promise<number> {
	let count = 0;
	for (const id of ids) {
		const result = await rejectResource(id, reviewerId, reason);
		if (result) count++;
	}
	return count;
}

export async function bulkDeleteResources(ids: string[]): Promise<number> {
	let count = 0;
	for (const id of ids) {
		const result = await deleteResource(id);
		if (result) count++;
	}
	return count;
}
