import { pageTotal } from '$lib/server/page-total';
import { revisionGuard, type ExpectedRevision } from '$lib/server/edit-revision';
import { PublicationError, requirePublishable } from '$lib/server/publication';
import { notifyDecision } from '$lib/server/submission-updates';
/**
 * Events data layer: single source of truth for reviewed event content.
 */
import {
	eq,
	ne,
	desc,
	asc,
	gte,
	lte,
	ilike,
	or,
	and,
	sql,
	inArray,
	notInArray,
	isNull,
	exists
} from 'drizzle-orm';
import { linkedOrganization, matchesWords } from '$lib/server/search-fold';
import { alias } from 'drizzle-orm/pg-core';
import { db, type DbExecutor } from '$lib/server/db';
import {
	bookmarks,
	canonicalRecords,
	eventListItems,
	events as eventsTable,
	eventSlugRedirects,
	organizations,
	recordImages,
	recordLinks,
	siteSettings,
	venues,
	user as userTable
} from '$lib/server/db/schema';
import { sanitizeRichTextHtml } from '$lib/server/sanitize-rich-text';
import { resolveAbsoluteUrl } from '$lib/config/public-assets';
import { SITE_TIME_ZONE, dateToSiteTimeInput, siteTimeToDate } from '$lib/utils/deadline';
import type { EventItem, PricingTier } from '$lib/data/kb';
import { readPricingTiers } from '$lib/utils/event-pricing';
import { buildModerationFields, containsPattern } from '$lib/server/admin-content';
import { toPublicItem } from '$lib/server/public-item';
import { toCalendarDate } from '$lib/server/ical';

export type EventRow = typeof eventsTable.$inferSelect;
export type EventInsert = typeof eventsTable.$inferInsert;
export type AdminEventListItem = EventItem & {
	createdAt?: string | null;
	submitterName?: string;
	submitterEmail?: string;
};

function formatDateForItem(d: Date | null): string | undefined {
	if (!d) return undefined;
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${m}/${day}/${y}`;
}

function rowToEventItem(
	row: EventRow,
	extra?: {
		organizationName?: string;
		venueName?: string;
		organizationSlug?: string;
		venueSlug?: string;
	}
): EventItem {
	const imageUrl = resolveAbsoluteUrl(row.imageUrl) ?? undefined;
	// The edit form shows the Pacific time that was typed. A day stored at UTC midnight has
	// no clock, so the form shows that date as it is.
	const atUtcMidnight = (date: Date | null) =>
		!date || date.toISOString().endsWith('T00:00:00.000Z');
	const dayOnly =
		Boolean(row.startDate) && atUtcMidnight(row.startDate) && atUtcMidnight(row.endDate);
	const formInput = (date: Date | null) =>
		date ? (dayOnly ? date.toISOString().slice(0, 16) : dateToSiteTimeInput(date)) : undefined;
	const imageUrls = Array.isArray(row.imageUrls)
		? (row.imageUrls as string[]).map((url) => resolveAbsoluteUrl(url) ?? url)
		: undefined;

	return {
		id: row.id,
		slug: row.slug,
		title: row.title,
		description: sanitizeRichTextHtml(row.description ?? undefined),
		coil: 'events',
		location: row.location ?? undefined,
		address: row.address ?? undefined,
		lat: row.lat ?? undefined,
		lng: row.lng ?? undefined,
		region: row.region ?? undefined,
		type: row.type ?? undefined,
		types: row.types ?? undefined,
		audience: row.audience ?? undefined,
		cost: row.cost ?? undefined,
		eventUrl: row.eventUrl ?? undefined,
		startDate: row.startDate?.toISOString() ?? undefined,
		startDateInput: formInput(row.startDate),
		endDate: row.endDate?.toISOString() ?? undefined,
		endDateInput: formInput(row.endDate),
		hostOrg: row.hostOrg ?? undefined,
		imageUrl,
		imageUrls,
		organizationId: row.organizationId ?? undefined,
		venueId: row.venueId ?? undefined,
		parentEventId: row.parentEventId ?? undefined,
		organizationName: extra?.organizationName ?? undefined,
		venueName: extra?.venueName ?? undefined,
		organizationSlug: extra?.organizationSlug ?? undefined,
		venueSlug: extra?.venueSlug ?? undefined,
		pricingTiers: readPricingTiers(row.pricingTiers) ?? undefined,
		priceMin: row.priceMin,
		priceMax: row.priceMax,
		registrationUrl: row.registrationUrl ?? undefined,
		registrationDeadline: row.registrationDeadline
			? formatDateForItem(row.registrationDeadline)
			: undefined,
		registrationDeadlineInput: row.registrationDeadline?.toISOString().slice(0, 10) ?? undefined,
		eventFormat: row.eventFormat ?? undefined,
		timezone: row.timezone ?? undefined,
		doorsOpenAt: row.doorsOpenAt?.toISOString() ?? undefined,
		doorsOpenAtInput: row.doorsOpenAt ? dateToSiteTimeInput(row.doorsOpenAt) : undefined,
		capacity: row.capacity ?? undefined,
		soldOut: row.soldOut ?? undefined,
		ageRestriction: row.ageRestriction ?? undefined,
		accessibilityNotes: row.accessibilityNotes ?? undefined,
		virtualEventUrl: row.virtualEventUrl ?? undefined,
		waitlistUrl: row.waitlistUrl ?? undefined,
		tags: row.tags ?? undefined,
		isAllDay: row.isAllDay ?? undefined,
		featured: row.featured ?? undefined,
		unlisted: row.unlisted ?? undefined,
		status: row.status,
		createdAt: row.createdAt?.toISOString() ?? undefined,
		updatedAt: row.updatedAt?.toISOString() ?? undefined,
		publishedAt: row.publishedAt?.toISOString() ?? undefined,
		cancelledAt: row.cancelledAt?.toISOString() ?? undefined,
		rejectedAt: row.rejectedAt?.toISOString() ?? undefined,
		contactEmail: row.contactEmail ?? undefined,
		contactName: row.contactName ?? undefined,
		contactPhone: row.contactPhone ?? undefined,
		adminNotes: row.adminNotes ?? undefined,
		rejectionReason: row.rejectionReason ?? undefined,
		submittedById: row.submittedById ?? undefined,
		reviewedById: row.reviewedById ?? undefined,
		source: row.source
	};
}

/** Item shape safe to send to public pages: moderation and submitter fields removed. */
export function publicRowToEventItem(
	...args: Parameters<typeof rowToEventItem>
): ReturnType<typeof rowToEventItem> {
	const item = toPublicItem(rowToEventItem(...args));
	// The public form stores a day with no clock at UTC midnight without the all-day flag.
	const utcMidnight = (value?: string) => !value || value.endsWith('T00:00:00.000Z');
	if (
		item.isAllDay ||
		(item.startDate && utcMidnight(item.startDate) && utcMidnight(item.endDate))
	) {
		// Preserve dates stored at UTC midnight. A time from the staff form belongs to its Pacific day.
		const calendarDate = (value?: string) =>
			value?.endsWith('T00:00:00.000Z')
				? value.slice(0, 10)
				: value && new Date(value).toLocaleDateString('sv-SE', { timeZone: SITE_TIME_ZONE });
		item.startDate = calendarDate(item.startDate);
		item.endDate = calendarDate(item.endDate);
	}
	return item;
}

// An event stays public through its last calendar day, so every public surface agrees.
// A day stored at UTC midnight is that calendar date; any other instant belongs to its Pacific day.
const lastInstant = sql`greatest(${eventsTable.startDate}, ${eventsTable.endDate})`;
const utcMidnight = (value: unknown) => sql`${value} = date_trunc('day', ${value}, 'UTC')`;
export const upcomingEvent = sql`(case
	when (${eventsTable.isAllDay} is true or ${utcMidnight(eventsTable.startDate)}) and ${utcMidnight(lastInstant)}
		then (${lastInstant} at time zone 'UTC')::date
	else (${lastInstant} at time zone ${SITE_TIME_ZONE})::date end)
	>= (now() at time zone ${SITE_TIME_ZONE})::date`;

/** Excludes unlisted events unless requested by an admin surface. */
export async function getEvents(options?: {
	includeIcal?: boolean;
	includeUnlisted?: boolean;
	futureOnly?: boolean;
	ids?: string[];
	ranges?: { start: Date; end: Date }[];
}): Promise<EventItem[]> {
	const rows = await db
		.select()
		.from(eventsTable)
		.where(
			and(
				eq(eventsTable.status, 'published'),
				options?.includeUnlisted ? undefined : sql`${eventsTable.unlisted} is not true`,
				options?.futureOnly ? upcomingEvent : undefined,
				options?.ids && inArray(eventsTable.id, options.ids),
				options?.ranges &&
					or(
						...options.ranges.map(({ start, end }) =>
							and(lte(eventsTable.startDate, end), gte(lastInstant, start.toISOString()))
						)
					)
			)
		)
		.orderBy(asc(eventsTable.startDate));
	return rows.map((row) => publicRowToEventItem(row));
}

/**
 * Get the target slug for a redirect if the given slug is an old slug.
 */
export async function getRedirectToSlug(fromSlug: string): Promise<string | null> {
	const [row] = await db
		.select({ toSlug: eventSlugRedirects.toSlug })
		.from(eventSlugRedirects)
		.where(eq(eventSlugRedirects.fromSlug, fromSlug))
		.limit(1);
	return row?.toSlug ?? null;
}

/**
 * Get one event by slug (with org/venue slugs for public links).
 */
export async function getEventBySlug(slug: string): Promise<EventItem | null> {
	const rows = await db
		.select({
			event: eventsTable,
			orgSlug: organizations.slug,
			venueSlug: venues.slug,
			orgName: organizations.name,
			venueName: venues.name
		})
		.from(eventsTable)
		.leftJoin(organizations, eq(eventsTable.organizationId, organizations.id))
		.leftJoin(venues, eq(eventsTable.venueId, venues.id))
		.where(eq(eventsTable.slug, slug))
		.limit(1);
	const r = rows[0];
	if (!r) return null;
	return publicRowToEventItem(r.event, {
		organizationName: r.orgName ?? undefined,
		venueName: r.venueName ?? undefined,
		organizationSlug: r.orgSlug ?? undefined,
		venueSlug: r.venueSlug ?? undefined
	});
}

/**
 * Get event by slug.
 */
export async function getEventBySlugOrIcalId(slug: string): Promise<EventItem | null> {
	return getEventBySlug(slug);
}

/**
 * Get one event by id (for admin editing).
 */
export async function getEventById(id: string): Promise<EventItem | null> {
	const rows = await db.select().from(eventsTable).where(eq(eventsTable.id, id)).limit(1);
	const row = rows[0];
	if (!row) return null;
	return rowToEventItem(row);
}

/**
 * The stored moderation times of one event. An EventItem carries them as
 * display dates, and writing those back would cut the publish time to midnight.
 */
export async function getEventModerationTimes(id: string) {
	const [stored] = await db
		.select({
			publishedAt: eventsTable.publishedAt,
			rejectedAt: eventsTable.rejectedAt,
			cancelledAt: eventsTable.cancelledAt
		})
		.from(eventsTable)
		.where(eq(eventsTable.id, id))
		.limit(1);
	return stored;
}

/**
 * Get upcoming published events for an organization (DB only), limit 20.
 */
export async function getUpcomingEventsByOrganizationId(
	organizationId: string
): Promise<EventItem[]> {
	const rows = await db
		.select()
		.from(eventsTable)
		.where(
			and(
				eq(eventsTable.organizationId, organizationId),
				eq(eventsTable.status, 'published'),
				upcomingEvent,
				or(eq(eventsTable.unlisted, false), isNull(eventsTable.unlisted))
			)
		)
		.orderBy(asc(eventsTable.startDate))
		.limit(20);
	return rows.map((r) => publicRowToEventItem(r));
}

export async function getEventsByOrganizationIdForWorkspace(
	organizationId: string
): Promise<EventItem[]> {
	const rows = await db
		.select()
		.from(eventsTable)
		.where(eq(eventsTable.organizationId, organizationId))
		.orderBy(desc(eventsTable.updatedAt));
	// Organization editors are not site moderators, so moderation fields stay out.
	return rows.map((row) => publicRowToEventItem(row));
}

export interface HomepageQueryOpts {
	limit: number;
	sortBy: string;
	sortDir: 'asc' | 'desc';
	futureOnly: boolean;
	excludedIds?: string[];
	searchQuery?: string;
}

export async function queryEventsForHomepage(opts: HomepageQueryOpts): Promise<EventItem[]> {
	const conditions = [
		eq(eventsTable.status, 'published'),
		or(eq(eventsTable.unlisted, false), isNull(eventsTable.unlisted))
	];
	if (opts.futureOnly) conditions.push(upcomingEvent);
	if (opts.excludedIds?.length) conditions.push(notInArray(eventsTable.id, opts.excludedIds));
	if (opts.searchQuery?.trim()) {
		const query = containsPattern(opts.searchQuery.trim());
		conditions.push(
			or(
				ilike(eventsTable.title, query),
				ilike(eventsTable.description, query),
				ilike(eventsTable.location, query),
				ilike(eventsTable.region, query),
				ilike(eventsTable.hostOrg, query),
				ilike(eventsTable.type, query)
			)!
		);
	}

	const sortCol =
		opts.sortBy === 'date'
			? eventsTable.startDate
			: opts.sortBy === 'title'
				? eventsTable.title
				: eventsTable.publishedAt;
	// Newest-first must not start with rows that have no date at all.
	const order = opts.sortDir === 'asc' ? asc(sortCol) : sql`${sortCol} desc nulls last`;

	const rows = await db
		.select()
		.from(eventsTable)
		.where(and(...conditions))
		.orderBy(order)
		.limit(opts.limit);
	return rows.map((r) => publicRowToEventItem(r));
}

/**
 * Get upcoming published events for a venue (DB only), limit 20.
 */
export async function getUpcomingEventsByVenueId(venueId: string): Promise<EventItem[]> {
	const rows = await db
		.select()
		.from(eventsTable)
		.where(
			and(
				eq(eventsTable.venueId, venueId),
				eq(eventsTable.status, 'published'),
				upcomingEvent,
				or(eq(eventsTable.unlisted, false), isNull(eventsTable.unlisted))
			)
		)
		.orderBy(asc(eventsTable.startDate))
		.limit(20);
	return rows.map((r) => publicRowToEventItem(r));
}

/**
 * Get related events (same org or venue), excluding current, published, upcoming, not unlisted, limit 6.
 */
export async function getRelatedEvents(
	eventId: string,
	organizationId?: string | null,
	venueId?: string | null
): Promise<EventItem[]> {
	const conditions = [
		ne(eventsTable.id, eventId),
		eq(eventsTable.status, 'published'),
		upcomingEvent,
		or(eq(eventsTable.unlisted, false), isNull(eventsTable.unlisted))
	];
	const sameOrgOrVenue =
		organizationId && venueId
			? or(eq(eventsTable.organizationId, organizationId), eq(eventsTable.venueId, venueId))
			: organizationId
				? eq(eventsTable.organizationId, organizationId)
				: venueId
					? eq(eventsTable.venueId, venueId)
					: null;
	if (!sameOrgOrVenue) return [];
	const rows = await db
		.select()
		.from(eventsTable)
		.where(and(...conditions, sameOrgOrVenue))
		.orderBy(asc(eventsTable.startDate))
		.limit(6);
	return rows.map((r) => publicRowToEventItem(r));
}

/** Get submission info (createdAt, submitter) for admin display. */
export async function getEventSubmissionInfo(
	eventId: string
): Promise<{ createdAt?: string; submitterName?: string; submitterEmail?: string }> {
	const rows = await db
		.select({
			createdAt: eventsTable.createdAt,
			submitterName: userTable.name,
			submitterEmail: userTable.email
		})
		.from(eventsTable)
		.leftJoin(userTable, eq(eventsTable.submittedById, userTable.id))
		.where(eq(eventsTable.id, eventId))
		.limit(1);
	const r = rows[0];
	if (!r) return {};
	return {
		createdAt: r.createdAt?.toISOString() ?? undefined,
		submitterName: r.submitterName ?? undefined,
		submitterEmail: r.submitterEmail ?? undefined
	};
}

function slugify(title: string): string {
	return (
		title
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '') || 'event'
	);
}

async function uniqueSlug(baseSlug: string): Promise<string> {
	let slug = baseSlug.slice(0, 100);
	let n = 0;
	while (true) {
		const existing = await db
			.select({ id: eventsTable.id })
			.from(eventsTable)
			.where(eq(eventsTable.slug, slug))
			.limit(1);
		// An address another event used to have still belongs to its old links.
		const retired = existing.length === 0 ? await getRedirectToSlug(slug) : null;
		if (existing.length === 0 && !retired) return slug;
		n += 1;
		slug = `${baseSlug.slice(0, 90)}-${n}`;
	}
}

// ── Admin queries ──────────────────────────────────────────

export async function getEventsForAdmin(opts: {
	status?: string;
	search?: string;
	page?: number;
	limit?: number;
	/** Where to start, when that is not at the top of a page. */
	offset?: number;
	sort?: 'updated' | 'start' | 'title';
	order?: 'asc' | 'desc';
}): Promise<{ events: AdminEventListItem[]; total: number }> {
	const page = opts.page ?? 1;
	const limit = opts.limit ?? 25;
	const offset = opts.offset ?? (page - 1) * limit;
	const sort = opts.sort ?? 'updated';
	const order = opts.order ?? 'desc';

	const conditions = [];
	if (opts.status && opts.status !== 'all') {
		conditions.push(eq(eventsTable.status, opts.status));
	}
	if (opts.search) {
		conditions.push(
			matchesWords(opts.search, [
				eventsTable.title,
				eventsTable.hostOrg,
				linkedOrganization(eventsTable.organizationId)
			])!
		);
	}

	const where = conditions.length > 0 ? and(...conditions) : undefined;

	const orderColumn =
		sort === 'title'
			? eventsTable.title
			: sort === 'start'
				? eventsTable.startDate
				: eventsTable.updatedAt;
	const orderByClause = order === 'asc' ? asc(orderColumn) : desc(orderColumn);

	const rows = await db
		.select({
			event: eventsTable,
			orgName: organizations.name,
			venueName: venues.name,
			submitterName: userTable.name,
			submitterEmail: userTable.email
		})
		.from(eventsTable)
		.leftJoin(organizations, eq(eventsTable.organizationId, organizations.id))
		.leftJoin(venues, eq(eventsTable.venueId, venues.id))
		.leftJoin(userTable, eq(eventsTable.submittedById, userTable.id))
		.where(where)
		// The id tiebreaker keeps rows with equal sort values on one page each.
		.orderBy(orderByClause, order === 'asc' ? asc(eventsTable.id) : desc(eventsTable.id))
		.limit(limit)
		.offset(offset);
	const total = await pageTotal(rows.length, limit, offset, () => db.$count(eventsTable, where));

	const items: AdminEventListItem[] = rows.map((r) => {
		const item = rowToEventItem(r.event, {
			organizationName: r.orgName ?? undefined,
			venueName: r.venueName ?? undefined
		});
		return {
			...item,
			createdAt: r.event.createdAt?.toISOString() ?? undefined,
			submitterName: r.submitterName ?? undefined,
			submitterEmail: r.submitterEmail ?? undefined
		};
	});

	return { events: items, total };
}

export async function getEventStatusCounts(): Promise<Record<string, number>> {
	const rows = await db
		.select({
			status: eventsTable.status,
			count: sql<number>`count(*)::int`
		})
		.from(eventsTable)
		.groupBy(eventsTable.status);

	const counts: Record<string, number> = {};
	for (const row of rows) {
		counts[row.status] = row.count;
	}
	return counts;
}

// ── Create / Update ────────────────────────────────────────

export async function createEvent(
	data: {
		title: string;
		description?: string;
		location?: string;
		address?: string;
		region?: string;
		audience?: string;
		cost?: string;
		eventUrl?: string;
		startDate?: string | Date;
		endDate?: string | Date;
		hostOrg?: string;
		lat?: number;
		lng?: number;
		type?: string;
		types?: string[];
		imageUrl?: string;
		imageUrls?: string[];
		organizationId?: string;
		venueId?: string;
		parentEventId?: string;
		pricingTiers?: PricingTier[];
		priceMin?: number;
		priceMax?: number;
		registrationUrl?: string;
		registrationDeadline?: string | Date;
		eventFormat?: string;
		timezone?: string;
		doorsOpenAt?: string | Date;
		capacity?: number;
		soldOut?: boolean;
		ageRestriction?: string;
		accessibilityNotes?: string;
		virtualEventUrl?: string;
		waitlistUrl?: string;
		tags?: string[];
		isAllDay?: boolean;
		contactEmail?: string;
		contactName?: string;
		contactPhone?: string;
		adminNotes?: string;
		submittedById?: string;
		reviewedById?: string;
		status?: string;
		source?: string;
		featured?: boolean;
		unlisted?: boolean;
		publishedAt?: Date;
	},
	database: DbExecutor = db
): Promise<EventItem> {
	const baseSlug = slugify(data.title);
	const slug = await uniqueSlug(baseSlug);
	// A typed time means Pacific time, not the server's zone.
	const startDate = data.startDate ? siteTimeToDate(data.startDate) : null;
	const endDate = data.endDate ? siteTimeToDate(data.endDate) : null;
	const registrationDeadline = data.registrationDeadline
		? new Date(data.registrationDeadline)
		: null;
	const doorsOpenAt = data.doorsOpenAt ? siteTimeToDate(data.doorsOpenAt) : null;
	const description = sanitizeRichTextHtml(data.description ?? undefined) ?? null;

	const insert = async (executor: DbExecutor) => {
		const [row] = await executor
			.insert(eventsTable)
			.values({
				slug,
				title: data.title,
				description,
				location: data.location ?? null,
				address: data.address ?? null,
				region: data.region ?? null,
				audience: data.audience ?? null,
				cost: data.cost ?? null,
				eventUrl: data.eventUrl ?? null,
				startDate,
				endDate,
				hostOrg: data.hostOrg ?? null,
				lat: data.lat ?? null,
				lng: data.lng ?? null,
				type: data.type ?? null,
				types: data.types ?? null,
				imageUrl: data.imageUrl ?? null,
				imageUrls: (data.imageUrls && data.imageUrls.length > 0 ? data.imageUrls : []) as string[],
				organizationId: data.organizationId || null,
				venueId: data.venueId || null,
				parentEventId: data.parentEventId || null,
				pricingTiers: data.pricingTiers ?? [],
				priceMin: data.priceMin ?? null,
				priceMax: data.priceMax ?? null,
				registrationUrl: data.registrationUrl ?? null,
				registrationDeadline,
				eventFormat: data.eventFormat ?? null,
				timezone: data.timezone ?? null,
				doorsOpenAt,
				capacity: data.capacity ?? null,
				soldOut: data.soldOut ?? false,
				ageRestriction: data.ageRestriction ?? null,
				accessibilityNotes: data.accessibilityNotes ?? null,
				virtualEventUrl: data.virtualEventUrl ?? null,
				waitlistUrl: data.waitlistUrl ?? null,
				tags: data.tags ?? null,
				// A day with no time (the public submit form) is an all-day event. Stored
				// as a timed one it would start at 4 PM Pacific the day before.
				isAllDay:
					data.isAllDay ??
					(isDateOnly(data.startDate) && (!data.endDate || isDateOnly(data.endDate))),
				contactEmail: data.contactEmail ?? null,
				contactName: data.contactName ?? null,
				contactPhone: data.contactPhone ?? null,
				adminNotes: data.adminNotes ?? null,
				submittedById: data.submittedById ?? null,
				reviewedById: data.reviewedById ?? null,
				status: data.status ?? 'pending',
				source: data.source ?? 'submission',
				featured: data.featured ?? false,
				unlisted: data.unlisted ?? false,
				publishedAt: data.publishedAt ?? null
			})
			.returning();
		if (!row) throw new Error('Insert did not return row');
		return rowToEventItem(row);
	};
	const parentEventId = data.parentEventId;
	if (!parentEventId) return insert(database);
	// Only the staff form sets a parent. It is checked under the series lock in its own
	// transaction, so a merge cannot remove the parent between the check and the insert.
	if (database !== db) throw new Error('An event with a parent is created only by the staff form.');
	return db.transaction(async (tx) => {
		await lockSeries(tx);
		if (!(await seriesAncestors(tx, parentEventId)).length) throw new MissingSeriesParentError();
		return insert(tx);
	});
}

export async function updateEvent(
	id: string,
	data: Partial<Omit<EventInsert, 'id' | 'createdAt'>>,
	database: DbExecutor = db,
	expected?: string | ExpectedRevision
): Promise<EventItem | null> {
	const nextData = { ...data };
	if ('description' in nextData) {
		nextData.description = sanitizeRichTextHtml(nextData.description ?? undefined) ?? null;
	}

	// The guarded update and the redirect changes commit together, and redirects change
	// only when the update applied: a refused (409) or failed save leaves old links alone.
	const save = async (executor: DbExecutor): Promise<EventItem | null> => {
		const [current] =
			data.slug != null
				? await executor
						.select({ slug: eventsTable.slug })
						.from(eventsTable)
						.where(eq(eventsTable.id, id))
						.for('update')
						.limit(1)
				: [];
		const [row] = await executor
			.update(eventsTable)
			.set(nextData)
			.where(
				and(
					eq(eventsTable.id, id),
					revisionGuard(eventsTable.status, eventsTable.updatedAt, expected)
				)
			)
			.returning();
		if (!row) return null;
		if (data.slug != null && current && current.slug !== data.slug) {
			// Keep every old link one hop from the live page. A redirect away from
			// the new slug (left by renaming back) or to the old one would otherwise
			// send visitors in a circle.
			await executor.delete(eventSlugRedirects).where(eq(eventSlugRedirects.fromSlug, data.slug));
			await executor
				.update(eventSlugRedirects)
				.set({ toSlug: data.slug })
				.where(eq(eventSlugRedirects.toSlug, current.slug));
			await executor
				.insert(eventSlugRedirects)
				.values({ fromSlug: current.slug, toSlug: data.slug })
				.onConflictDoUpdate({
					target: eventSlugRedirects.fromSlug,
					set: { toSlug: data.slug }
				});
		}
		return rowToEventItem(row);
	};
	// Only the staff editor sets a parent, and it saves through its own transaction here.
	return database === db
		? db.transaction(async (tx) => {
				// A parent from below this event in its own series would make the series loop.
				if (data.parentEventId) {
					await lockSeries(tx);
					const above = await seriesAncestors(tx, data.parentEventId);
					if (!above.length) throw new MissingSeriesParentError();
					if (above.some((row) => row.id === id))
						throw new SeriesCycleError(
							'An event cannot sit inside its own series. Choose a parent that is not one of its own events.'
						);
				}
				return save(tx);
			})
		: save(database);
}

/**
 * Clone an event as a new draft (new id, slug, clear moderation fields). The source is read
 * under the series lock, so a merge cannot remove the parent the clone copies.
 */
export async function cloneEvent(sourceId: string): Promise<EventItem | null> {
	return db.transaction(async (tx) => {
		await lockSeries(tx);
		const [source] = await tx
			.select()
			.from(eventsTable)
			.where(eq(eventsTable.id, sourceId))
			.limit(1);
		if (!source) return null;
		const baseSlug = slugify(source.title) + '-copy';
		const slug = await uniqueSlug(baseSlug);
		const {
			id: _id,
			createdAt: _c,
			updatedAt: _u,
			slug: _s,
			status: _st,
			publishedAt: _pa,
			rejectedAt: _ra,
			cancelledAt: _ca,
			reviewedById: _rb,
			submittedById: _sb,
			source: _sr,
			...rest
		} = source;
		const [row] = await tx
			.insert(eventsTable)
			.values({
				...rest,
				slug,
				status: 'draft',
				publishedAt: null,
				rejectedAt: null,
				cancelledAt: null,
				reviewedById: null,
				submittedById: null,
				source: 'admin'
			})
			.returning();
		if (!row) return null;
		return rowToEventItem(row);
	});
}

function isDateOnly(value: unknown): boolean {
	return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

// ── Moderation ─────────────────────────────────────────────

export async function approveEvent(
	id: string,
	reviewerId: string,
	pendingOnly = false
): Promise<EventItem | null> {
	const [stored] = await db.select().from(eventsTable).where(eq(eventsTable.id, id)).limit(1);
	if (!stored?.status) return null;
	const current = rowToEventItem(stored);
	// The work queue only lists pending items, so a decision made from a stale
	// page must not undo another reviewer's rejection.
	if (pendingOnly && stored.status !== 'pending') return null;
	requirePublishable({ ...current, kind: 'events' });
	const [row] = await db
		.update(eventsTable)
		// The stored row, because an EventItem has display dates, and writing one of those back
		// would cut the publish time to midnight.
		.set(buildModerationFields(stored, { status: 'published', reviewerId }))
		.where(and(eq(eventsTable.id, id), eq(eventsTable.status, stored.status)))
		.returning();
	if (!row) return null;
	await notifyDecision(current, 'published');
	return rowToEventItem(row);
}

export async function rejectEvent(
	id: string,
	reviewerId: string,
	reason?: string
): Promise<EventItem | null> {
	const [stored] = await db.select().from(eventsTable).where(eq(eventsTable.id, id)).limit(1);
	// Only a submission awaiting review can be rejected.
	if (stored?.status !== 'pending') return null;
	const [row] = await db
		.update(eventsTable)
		.set(
			buildModerationFields(stored, {
				status: 'rejected',
				reviewerId,
				rejectionReason: reason ?? null
			})
		)
		.where(and(eq(eventsTable.id, id), eq(eventsTable.status, stored.status)))
		.returning();
	if (!row) return null;
	await notifyDecision(rowToEventItem(stored), 'rejected');
	return rowToEventItem(row);
}

/**
 * Deletes an event under the series lock and hands its children to its own parent, so no
 * series is left pointing at an event that is gone.
 */
export async function deleteEvent(id: string): Promise<boolean> {
	return db.transaction(async (tx) => {
		await lockSeries(tx);
		const [deleted] = await tx
			.delete(eventsTable)
			.where(eq(eventsTable.id, id))
			.returning({ parentEventId: eventsTable.parentEventId });
		if (!deleted) return false;
		await tx
			.update(eventsTable)
			.set({ parentEventId: deleted.parentEventId === id ? null : deleted.parentEventId })
			.where(eq(eventsTable.parentEventId, id));
		return true;
	});
}

// ── Bulk actions ───────────────────────────────────────────

export async function bulkRejectEvents(
	ids: string[],
	reviewerId: string,
	reason?: string
): Promise<number> {
	let count = 0;
	for (const id of ids) {
		const item = await rejectEvent(id, reviewerId, reason);
		if (item) count++;
	}
	return count;
}

export async function bulkDeleteEvents(ids: string[]): Promise<number> {
	if (ids.length === 0) return 0;
	let count = 0;
	for (const id of ids) {
		const deleted = await deleteEvent(id);
		if (deleted) count++;
	}
	return count;
}

// ── Series / child events ──────────────────────────────────

export async function getChildEvents(parentId: string): Promise<EventItem[]> {
	const rows = await db
		.select()
		.from(eventsTable)
		.where(eq(eventsTable.parentEventId, parentId))
		.orderBy(eventsTable.startDate);
	return rows.map((r) => rowToEventItem(r));
}

// ── Duplicate detection ────────────────────────────────────

/** Edits between two titles, or `limit` + 1 once they are sure to need more than `limit`. */
export function levenshtein(a: string, b: string, limit: number): number {
	let above = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		const row = [i];
		let least = i;
		for (let j = 1; j <= b.length; j++) {
			row[j] =
				a[i - 1] === b[j - 1] ? above[j - 1] : 1 + Math.min(above[j], row[j - 1], above[j - 1]);
			if (row[j] < least) least = row[j];
		}
		if (least > limit) return limit + 1;
		above = row;
	}
	return above[b.length];
}

type Dated = { title: string; startDate: Date | null; endDate: Date | null };

/**
 * Yearly events share a title, so "Summit 2028" and "Summit 2029" are not copies. An event with
 * no date is judged by the year in its title, against the other's title or dates.
 */
export function namesAnotherYear(a: Dated, b: Dated): boolean {
	const inTitle = (event: Dated): string[] => event.title.match(/\b20\d\d\b/g) ?? [];
	const inDates = (event: Dated) =>
		[event.startDate, event.endDate].flatMap((date) => toCalendarDate(date)?.slice(0, 4) ?? []);
	let first = inTitle(a);
	let second = inTitle(b);
	if (!first.length && !b.startDate) first = inDates(a);
	if (!second.length && !a.startDate) second = inDates(b);
	return first.length > 0 && second.length > 0 && !first.some((year) => second.includes(year));
}

export async function findDuplicates(threshold = 0.3) {
	const rows = await db
		.select({
			id: eventsTable.id,
			title: eventsTable.title,
			status: eventsTable.status,
			source: eventsTable.source,
			imageUrl: eventsTable.imageUrl,
			hostOrg: eventsTable.hostOrg,
			organizationName: organizations.name,
			location: eventsTable.location,
			venueName: venues.name,
			startDate: eventsTable.startDate,
			endDate: eventsTable.endDate
		})
		.from(eventsTable)
		.leftJoin(organizations, eq(eventsTable.organizationId, organizations.id))
		.leftJoin(venues, eq(eventsTable.venueId, venues.id))
		.where(inArray(eventsTable.status, ['published', 'pending']))
		.orderBy(eventsTable.startDate);

	const groups: { group: typeof rows }[] = [];
	const used = new Set<string>();
	const titles = rows.map((row) => row.title.toLowerCase());
	const firstUndated = rows.findIndex((row) => !row.startDate);

	for (const [i, event] of rows.entries()) {
		if (used.has(event.id)) continue;
		const group = [event];
		const latest = event.startDate ? event.startDate.getTime() + 3 * 86_400_000 : Infinity;
		for (let j = i + 1; j < rows.length; j++) {
			// Sorted dates let us jump straight to undated records, which still need a title check.
			const next = rows[j].startDate;
			if (next && next.getTime() > latest) {
				if (firstUndated < 0) break;
				j = firstUndated;
			}
			if (used.has(rows[j].id)) continue;
			const a = titles[i];
			const b = titles[j];
			const size = Math.max(a.length, b.length);
			if (!size || Math.abs(a.length - b.length) / size > threshold) continue;
			const limit = Math.ceil(threshold * size);
			if (a !== b && 1 - levenshtein(a, b, limit) / size < 1 - threshold) continue;
			if (namesAnotherYear(event, rows[j])) continue;
			group.push(rows[j]);
			used.add(rows[j].id);
		}
		if (group.length > 1) groups.push({ group });
	}
	return groups;
}

export class SeriesCycleError extends Error {
	constructor(
		message = 'This merge would put an event inside its own series. Merge from the top of the series instead.'
	) {
		super(message);
	}
}

/** The chosen parent is gone (merged or deleted). A SeriesCycleError, so every caller shows it. */
export class MissingSeriesParentError extends SeriesCycleError {
	constructor() {
		super('The parent event no longer exists. Choose another parent.');
	}
}

/**
 * Serializes every change that can add a link to a series (a new parent, a merge) or remove an
 * event one may point at (a merge, a clone's read, a delete), until the transaction ends, so two
 * of them cannot together make a loop or leave a link to an event that is gone.
 */
function lockSeries(executor: Pick<typeof db, 'execute'>) {
	return executor.execute(sql`select pg_advisory_xact_lock(hashtext('events:series'))`);
}

/** `eventId` and every event above it in its series, nearest first. Stops at a loop. */
function seriesAncestors(executor: Pick<typeof db, 'execute'>, eventId: string) {
	return executor.execute<{ id: string; parent_event_id: string | null }>(sql`
		with recursive up(id, parent_event_id) as (
			select id, parent_event_id from events where id = ${eventId}
			union
			select e.id, e.parent_event_id from events e join up on e.id = up.parent_event_id
		)
		select id, parent_event_id from up`);
}

/**
 * What the kept event takes from a duplicate when it has none itself. Details that only make
 * sense together share a line and come from one event.
 */
const mergeFields = [
	['description'],
	['location'],
	['address'],
	['lat', 'lng'],
	['venueId'],
	['region'],
	['type', 'types'],
	['tags'],
	['audience'],
	['cost', 'priceMin', 'priceMax', 'pricingTiers'],
	['eventUrl'],
	['imageUrl'],
	['imageUrls'],
	['organizationId'],
	['hostOrg'],
	['registrationUrl'],
	['registrationDeadline'],
	['waitlistUrl'],
	['eventFormat'],
	['virtualEventUrl'],
	['doorsOpenAt'],
	['capacity'],
	['ageRestriction'],
	['accessibilityNotes'],
	['contactEmail'],
	['contactName'],
	['contactPhone']
] as const satisfies readonly (readonly (keyof EventRow)[])[];

const isBlank = (value: unknown) =>
	value == null ||
	(typeof value === 'string' ? !value.trim() : Array.isArray(value) && value.length === 0);

/** Homepage picks name an event by id, so the merged ones now name the kept event, once. */
async function moveHomepagePicks(
	tx: Pick<typeof db, 'select' | 'update'>,
	ids: string[],
	keeper: Pick<EventRow, 'id' | 'title'>
) {
	const rows = await tx
		.select()
		.from(siteSettings)
		.where(inArray(siteSettings.key, ['homepage_config', 'homepage_config_draft']))
		.for('update');
	for (const { key, value } of rows) {
		if (!value || !ids.some((id) => value.includes(id))) continue;
		let config: unknown;
		try {
			config = JSON.parse(value, (_name, part) => {
				if (Array.isArray(part)) {
					let kept = false;
					return part.filter((pick) => pick?.itemId !== keeper.id || (!kept && (kept = true)));
				}
				return ids.includes(part?.itemId)
					? { ...part, itemId: keeper.id, title: keeper.title }
					: part;
			});
		} catch {
			continue;
		}
		await tx
			.update(siteSettings)
			.set({ value: JSON.stringify(config) })
			.where(eq(siteSettings.key, key));
	}
}

export async function mergeEvents(
	keeperId: string,
	mergeIds: string[]
): Promise<{ event: EventItem } | null> {
	const ids = Array.from(new Set(mergeIds.filter((id) => id && id !== keeperId)));
	const submissions: EventRow[] = [];
	const result = await db.transaction(async (tx) => {
		await lockSeries(tx);
		const [keeper] = await tx
			.select()
			.from(eventsTable)
			.where(eq(eventsTable.id, keeperId))
			.limit(1)
			.for('update');
		if (!keeper) return null;
		// Merging into it would lose the others too, and tell the people who sent them the wrong thing.
		if (ids.length && keeper.status !== 'published' && keeper.status !== 'pending')
			throw new PublicationError(
				'Someone changed the event you are keeping, so it is no longer live or waiting. Reload the page.'
			);

		const mergeable = ids.length
			? await tx.select().from(eventsTable).where(inArray(eventsTable.id, ids))
			: [];

		// The others are removed, so this would quietly take the event off the site.
		if (keeper.status !== 'published' && mergeable.some(({ status }) => status === 'published'))
			throw new PublicationError('Keep the published event, so it stays on the site.');

		const merged: Partial<EventInsert> = {};
		for (const row of mergeable) {
			if (!keeper.startDate && !merged.startDate && row.startDate) {
				merged.startDate = row.startDate;
				merged.endDate = row.endDate;
				merged.isAllDay = row.isAllDay;
				merged.timezone = row.timezone;
			} else if (
				!keeper.endDate &&
				!merged.endDate &&
				+(keeper.startDate ?? 0) === +(row.startDate ?? 0)
			)
				merged.endDate = row.endDate;
		}
		for (const fields of mergeFields) {
			if (!fields.every((field) => isBlank(keeper[field]))) continue;
			const from = mergeable.find((row) => !fields.every((field) => isBlank(row[field])));
			if (from) Object.assign(merged, ...fields.map((field) => ({ [field]: from[field] })));
		}
		// A sign-up link taken from a sold-out event must not read as open.
		const signup =
			mergeable.find((row) => !isBlank(row.registrationUrl)) ??
			mergeable.find((row) => !isBlank(row.waitlistUrl));
		if (isBlank(keeper.registrationUrl) && signup?.soldOut) merged.soldOut = true;
		if (keeper.status === 'published') {
			// One of them was in the public lists, so the kept event is too.
			const live = mergeable.filter((row) => row.status === 'published');
			if (keeper.unlisted && live.some((row) => !row.unlisted)) merged.unlisted = false;
			if (!keeper.featured && live.some((row) => row.featured)) merged.featured = true;
		} else if (keeper.status === 'pending' && !keeper.submittedById) {
			// Still waiting for a decision, which the person who sent it in should hear.
			const sent = mergeable.find((row) => row.status === 'pending' && row.submittedById);
			if (sent) merged.submittedById = sent.submittedById;
		}
		submissions.push(
			...mergeable.filter(
				(row) =>
					row.status === 'pending' &&
					row.submittedById !== (merged.submittedById ?? keeper.submittedById)
			)
		);
		// Staff notes say different things, so every one is kept.
		const notes = [keeper, ...mergeable].map((row) => row.adminNotes?.trim()).filter(Boolean);
		if (mergeable.some((row) => row.adminNotes?.trim()))
			merged.adminNotes = [...new Set(notes)].join('\n\n');

		// If the kept event sat under a duplicate, it takes that duplicate's place
		// in the series: climb past merged rows to the first parent that survives.
		// Without a parent of its own, it takes the first one a duplicate can give it.
		const mergeableById = new Map(mergeable.map((row) => [row.id, row]));
		let parentId: string | null = null;
		for (const from of keeper.parentEventId ? [keeper] : mergeable) {
			parentId = from.parentEventId;
			const seen = new Set<string>();
			while (parentId && mergeableById.has(parentId) && !seen.has(parentId)) {
				seen.add(parentId);
				parentId = mergeableById.get(parentId)!.parentEventId;
			}
			if (parentId === keeperId || (parentId && mergeableById.has(parentId))) parentId = null;
			if (!parentId) continue;

			// The duplicates' children move under the kept event. If one of them is an ancestor the
			// kept event keeps, the series would loop, so refuse before changing anything.
			const ancestors = await seriesAncestors(tx, parentId);
			if (
				!ancestors.some(
					(row) =>
						row.id === keeperId ||
						(row.parent_event_id !== null && mergeableById.has(row.parent_event_id))
				)
			)
				break;
			if (keeper.parentEventId) throw new SeriesCycleError();
			parentId = null;
		}
		if (parentId !== keeper.parentEventId) merged.parentEventId = parentId;

		if (Object.keys(merged).length > 0) {
			await tx.update(eventsTable).set(merged).where(eq(eventsTable.id, keeperId));
		}

		// Series children of the duplicates now belong to the kept event.
		if (mergeable.length) {
			await tx
				.update(eventsTable)
				.set({ parentEventId: keeperId })
				.where(
					and(
						inArray(
							eventsTable.parentEventId,
							mergeable.map((row) => row.id)
						),
						ne(eventsTable.id, keeperId)
					)
				);
		}

		// Move what points at the duplicates. Where the kept event already has
		// the same list item, save, link or image, drop the duplicate's copy.
		const keptLink = alias(recordLinks, 'kept_link');
		const keptImage = alias(recordImages, 'kept_image');
		for (const { id, slug } of mergeable) {
			const keptLists = tx
				.select({ listId: eventListItems.listId })
				.from(eventListItems)
				.where(eq(eventListItems.eventId, keeperId));
			await tx
				.delete(eventListItems)
				.where(and(eq(eventListItems.eventId, id), inArray(eventListItems.listId, keptLists)));
			await tx
				.update(eventListItems)
				.set({ eventId: keeperId })
				.where(eq(eventListItems.eventId, id));

			const isEventSave = (itemId: string) =>
				and(eq(bookmarks.itemType, 'event'), eq(bookmarks.itemId, itemId));
			const keptSavers = tx
				.select({ userId: bookmarks.userId })
				.from(bookmarks)
				.where(isEventSave(keeperId));
			await tx.delete(bookmarks).where(and(isEventSave(id), inArray(bookmarks.userId, keptSavers)));
			await tx.update(bookmarks).set({ itemId: keeperId }).where(isEventSave(id));

			const linkOf = (itemId: string) =>
				and(eq(recordLinks.coil, 'events'), eq(recordLinks.publishedRecordId, itemId));
			await tx.delete(recordLinks).where(
				and(
					linkOf(id),
					exists(
						tx
							.select({ id: keptLink.id })
							.from(keptLink)
							.where(
								and(
									eq(keptLink.coil, 'events'),
									eq(keptLink.publishedRecordId, keeperId),
									eq(keptLink.role, recordLinks.role),
									eq(keptLink.url, recordLinks.url)
								)
							)
					)
				)
			);
			await tx.update(recordLinks).set({ publishedRecordId: keeperId }).where(linkOf(id));

			const imageOf = (itemId: string) =>
				and(eq(recordImages.coil, 'events'), eq(recordImages.publishedRecordId, itemId));
			await tx.delete(recordImages).where(
				and(
					imageOf(id),
					exists(
						tx
							.select({ id: keptImage.id })
							.from(keptImage)
							.where(
								and(
									eq(keptImage.coil, 'events'),
									eq(keptImage.publishedRecordId, keeperId),
									eq(keptImage.imageUrl, recordImages.imageUrl)
								)
							)
					)
				)
			);
			await tx.update(recordImages).set({ publishedRecordId: keeperId }).where(imageOf(id));

			await tx
				.update(canonicalRecords)
				.set({ publishedRecordId: keeperId })
				.where(
					and(eq(canonicalRecords.coil, 'events'), eq(canonicalRecords.publishedRecordId, id))
				);

			if (slug !== keeper.slug) {
				await tx
					.update(eventSlugRedirects)
					.set({ toSlug: keeper.slug })
					.where(eq(eventSlugRedirects.toSlug, slug));
				await tx
					.insert(eventSlugRedirects)
					.values({ fromSlug: slug, toSlug: keeper.slug })
					.onConflictDoUpdate({
						target: eventSlugRedirects.fromSlug,
						set: { toSlug: keeper.slug }
					});
			}
		}

		if (ids.length) {
			await moveHomepagePicks(tx, ids, keeper);
			await tx.delete(eventsTable).where(inArray(eventsTable.id, ids));
		}

		const [updated] = await tx
			.select()
			.from(eventsTable)
			.where(eq(eventsTable.id, keeperId))
			.limit(1);
		if (!updated) return null;
		return { event: rowToEventItem(updated) };
	});
	if (result)
		await Promise.all(submissions.map((row) => notifyDecision(row, 'published', result.event)));
	return result;
}
