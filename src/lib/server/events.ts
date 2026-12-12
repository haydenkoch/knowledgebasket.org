import { requirePublishable } from '$lib/server/publication';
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
	isNull
} from 'drizzle-orm';
import { db, type DbExecutor } from '$lib/server/db';
import {
	events as eventsTable,
	eventSlugRedirects,
	organizations,
	venues,
	user as userTable
} from '$lib/server/db/schema';
import { indexEvent, removeDocument, removeDocuments } from '$lib/server/meilisearch';
import { getSourceProvenanceByPublishedRecord } from '$lib/server/source-provenance';
import { sanitizeRichTextHtml } from '$lib/server/sanitize-rich-text';
import { resolveAbsoluteUrl } from '$lib/config/public-assets';
import { SITE_TIME_ZONE } from '$lib/utils/deadline';
import { stripHtml } from '$lib/utils/format';
import type { EventItem, PricingTier } from '$lib/data/kb';
import { buildModerationFields } from '$lib/server/admin-content';
import { toPublicItem } from '$lib/server/public-item';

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
		startDateInput: row.startDate?.toISOString().slice(0, 16) ?? undefined,
		endDate: row.endDate?.toISOString() ?? undefined,
		endDateInput: row.endDate?.toISOString().slice(0, 16) ?? undefined,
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
		pricingTiers: (row.pricingTiers as PricingTier[]) ?? undefined,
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
		doorsOpenAtInput: row.doorsOpenAt?.toISOString().slice(0, 16) ?? undefined,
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
		publishedAt: row.publishedAt ? formatDateForItem(row.publishedAt) : undefined,
		cancelledAt: row.cancelledAt ? formatDateForItem(row.cancelledAt) : undefined,
		rejectedAt: row.rejectedAt ? formatDateForItem(row.rejectedAt) : undefined,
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
function publicRowToEventItem(
	...args: Parameters<typeof rowToEventItem>
): ReturnType<typeof rowToEventItem> {
	const item = toPublicItem(rowToEventItem(...args));
	if (item.isAllDay) {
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

// All-day dates are inclusive. Timed events end at the actual instant.
const lastInstant = sql`greatest(${eventsTable.startDate}, ${eventsTable.endDate})`;
const upcomingEvent = sql`case when ${eventsTable.isAllDay} then
	(case when ${lastInstant} = date_trunc('day', ${lastInstant}, 'UTC')
		then (${lastInstant} at time zone 'UTC')::date
		else (${lastInstant} at time zone ${SITE_TIME_ZONE})::date end)
		>= (now() at time zone ${SITE_TIME_ZONE})::date
	else ${lastInstant} >= now() end`;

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
 * Search events from DB (no Meilisearch). Used when Meilisearch is not configured.
 * Matches query words against title, description, location, region, hostOrg; returns up to 50.
 */
export async function searchEventsFromDb(q: string): Promise<EventItem[]> {
	const trimmed = q?.trim();
	if (!trimmed || trimmed.length < 2) return [];
	const words = trimmed
		.toLowerCase()
		.split(/\s+/)
		.filter((w) => w.length > 0);
	const events = await getEvents({ includeIcal: false });
	const hay = (e: EventItem) =>
		[
			e.title,
			e.description ? stripHtml(e.description) : '',
			e.location ?? '',
			e.region ?? '',
			e.hostOrg ?? ''
		]
			.join(' ')
			.toLowerCase();
	const out = events.filter((e) => words.every((w) => hay(e).includes(w)));
	return out.slice(0, 50);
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
	try {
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
		const item = publicRowToEventItem(r.event, {
			organizationName: r.orgName ?? undefined,
			venueName: r.venueName ?? undefined,
			organizationSlug: r.orgSlug ?? undefined,
			venueSlug: r.venueSlug ?? undefined
		});
		item.provenance = await getSourceProvenanceByPublishedRecord('events', r.event.id);
		return item;
	} catch (err) {
		console.warn('[events] getEventBySlug failed:', err);
		return null;
	}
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

/**
 * Get the next N upcoming published events (non-unlisted).
 */
export async function getUpcomingEvents(limit: number): Promise<EventItem[]> {
	const rows = await db
		.select()
		.from(eventsTable)
		.where(
			and(
				eq(eventsTable.status, 'published'),
				upcomingEvent,
				or(eq(eventsTable.unlisted, false), isNull(eventsTable.unlisted))
			)
		)
		.orderBy(asc(eventsTable.startDate))
		.limit(limit);
	return rows.map((r) => publicRowToEventItem(r));
}

/**
 * Get the N most recently published events (non-unlisted).
 */
export async function getRecentEvents(limit: number): Promise<EventItem[]> {
	const rows = await db
		.select()
		.from(eventsTable)
		.where(
			and(
				eq(eventsTable.status, 'published'),
				or(eq(eventsTable.unlisted, false), isNull(eventsTable.unlisted))
			)
		)
		.orderBy(desc(eventsTable.publishedAt))
		.limit(limit);
	return rows.map((r) => publicRowToEventItem(r));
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
		const query = `%${opts.searchQuery.trim()}%`;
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
	const orderFn = opts.sortDir === 'asc' ? asc : desc;

	const rows = await db
		.select()
		.from(eventsTable)
		.where(and(...conditions))
		.orderBy(orderFn(sortCol))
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
		if (existing.length === 0) return slug;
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
	sort?: 'updated' | 'start' | 'title';
	order?: 'asc' | 'desc';
}): Promise<{ events: AdminEventListItem[]; total: number }> {
	const page = opts.page ?? 1;
	const limit = opts.limit ?? 25;
	const offset = (page - 1) * limit;
	const sort = opts.sort ?? 'updated';
	const order = opts.order ?? 'desc';

	const conditions = [];
	if (opts.status && opts.status !== 'all') {
		conditions.push(eq(eventsTable.status, opts.status));
	}
	if (opts.search) {
		conditions.push(
			or(
				ilike(eventsTable.title, `%${opts.search}%`),
				ilike(eventsTable.hostOrg, `%${opts.search}%`)
			)!
		);
	}

	const where = conditions.length > 0 ? and(...conditions) : undefined;

	const [countResult] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(eventsTable)
		.where(where);
	const total = countResult?.count ?? 0;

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
		unlisted?: boolean;
		publishedAt?: Date;
	},
	database: DbExecutor = db
): Promise<EventItem> {
	const baseSlug = slugify(data.title);
	const slug = await uniqueSlug(baseSlug);
	const startDate = data.startDate ? new Date(data.startDate) : null;
	const endDate = data.endDate ? new Date(data.endDate) : null;
	const registrationDeadline = data.registrationDeadline
		? new Date(data.registrationDeadline)
		: null;
	const doorsOpenAt = data.doorsOpenAt ? new Date(data.doorsOpenAt) : null;
	const description = sanitizeRichTextHtml(data.description ?? undefined) ?? null;

	const [row] = await database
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
			isAllDay: data.isAllDay ?? false,
			contactEmail: data.contactEmail ?? null,
			contactName: data.contactName ?? null,
			contactPhone: data.contactPhone ?? null,
			adminNotes: data.adminNotes ?? null,
			submittedById: data.submittedById ?? null,
			reviewedById: data.reviewedById ?? null,
			status: data.status ?? 'pending',
			source: data.source ?? 'submission',
			unlisted: data.unlisted ?? false,
			publishedAt: data.publishedAt ?? null
		})
		.returning();
	if (!row) throw new Error('Insert did not return row');
	const item = rowToEventItem(row);
	if (row.status === 'published') await indexEvent(item);
	return item;
}

export async function updateEvent(
	id: string,
	data: Partial<Omit<EventInsert, 'id' | 'createdAt'>>,
	database: DbExecutor = db,
	expectedStatus?: string
): Promise<EventItem | null> {
	const nextData = { ...data };
	if ('description' in nextData) {
		nextData.description = sanitizeRichTextHtml(nextData.description ?? undefined) ?? null;
	}

	if (data.slug != null) {
		const [current] = await database
			.select({ slug: eventsTable.slug })
			.from(eventsTable)
			.where(eq(eventsTable.id, id))
			.limit(1);
		if (current && current.slug !== data.slug) {
			await database
				.insert(eventSlugRedirects)
				.values({ fromSlug: current.slug, toSlug: data.slug })
				.onConflictDoNothing({ target: eventSlugRedirects.fromSlug });
		}
	}
	const [row] = await database
		.update(eventsTable)
		.set(nextData)
		.where(
			and(
				eq(eventsTable.id, id),
				expectedStatus ? eq(eventsTable.status, expectedStatus) : undefined
			)
		)
		.returning();
	if (!row) return null;
	return rowToEventItem(row);
}

/** Clone an event as a new draft (new id, slug, clear moderation fields). */
export async function cloneEvent(sourceId: string): Promise<EventItem | null> {
	const [source] = await db.select().from(eventsTable).where(eq(eventsTable.id, sourceId)).limit(1);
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
	const [row] = await db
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
}

// ── Moderation ─────────────────────────────────────────────

export async function approveEvent(id: string, reviewerId: string): Promise<EventItem | null> {
	const current = await getEventById(id);
	if (!current?.status) return null;
	requirePublishable({ ...current, kind: 'events' });
	const [row] = await db
		.update(eventsTable)
		.set(
			buildModerationFields(current, {
				status: 'published',
				reviewerId
			})
		)
		.where(and(eq(eventsTable.id, id), eq(eventsTable.status, current.status)))
		.returning();
	if (!row) return null;
	await notifyDecision(current, 'published');
	const item = rowToEventItem(row);
	await indexEvent(item);
	return item;
}

export async function rejectEvent(
	id: string,
	reviewerId: string,
	reason?: string
): Promise<EventItem | null> {
	const current = await getEventById(id);
	if (!current?.status) return null;
	const [row] = await db
		.update(eventsTable)
		.set(
			buildModerationFields(current, {
				status: 'rejected',
				reviewerId,
				rejectionReason: reason ?? null
			})
		)
		.where(and(eq(eventsTable.id, id), eq(eventsTable.status, current.status)))
		.returning();
	if (!row) return null;
	await notifyDecision(current, 'rejected');
	await removeDocument('events', row.id);
	return rowToEventItem(row);
}

export async function cancelEvent(id: string): Promise<EventItem | null> {
	const current = await getEventById(id);
	if (!current) return null;
	const [row] = await db
		.update(eventsTable)
		.set(
			buildModerationFields(current, {
				status: 'cancelled',
				allowCancelled: true,
				preservePublishedOnCancel: true
			})
		)
		.where(eq(eventsTable.id, id))
		.returning();
	if (!row) return null;
	await removeDocument('events', row.id);
	return rowToEventItem(row);
}

export async function deleteEvent(id: string): Promise<boolean> {
	const result = await db.delete(eventsTable).where(eq(eventsTable.id, id)).returning();
	if (result.length > 0) await removeDocument('events', id);
	return result.length > 0;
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

function levenshtein(a: string, b: string): number {
	const m = a.length;
	const n = b.length;
	const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
	for (let i = 0; i <= m; i++) dp[i][0] = i;
	for (let j = 0; j <= n; j++) dp[0][j] = j;
	for (let i = 1; i <= m; i++) {
		for (let j = 1; j <= n; j++) {
			dp[i][j] =
				a[i - 1] === b[j - 1]
					? dp[i - 1][j - 1]
					: 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
		}
	}
	return dp[m][n];
}

export async function findDuplicates(threshold = 0.3) {
	const rows = await db
		.select({
			id: eventsTable.id,
			title: eventsTable.title,
			status: eventsTable.status,
			startDate: eventsTable.startDate
		})
		.from(eventsTable)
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
			if (a !== b && 1 - levenshtein(a, b) / size < 1 - threshold) continue;
			group.push(rows[j]);
			used.add(rows[j].id);
		}
		if (group.length > 1) groups.push({ group });
	}
	return groups;
}

export async function mergeEvents(
	keeperId: string,
	mergeIds: string[]
): Promise<{ event: EventItem; searchSynced: boolean } | null> {
	const [keeper] = await db.select().from(eventsTable).where(eq(eventsTable.id, keeperId)).limit(1);
	if (!keeper) return null;

	const mergeable = await db.select().from(eventsTable).where(inArray(eventsTable.id, mergeIds));

	const merged: Partial<EventInsert> = {};
	for (const row of mergeable) {
		if (!keeper.description && row.description) merged.description = row.description;
		if (!keeper.location && row.location) merged.location = row.location;
		if (!keeper.address && row.address) merged.address = row.address;
		if (!keeper.eventUrl && row.eventUrl) merged.eventUrl = row.eventUrl;
		if (!keeper.imageUrl && row.imageUrl) merged.imageUrl = row.imageUrl;
		if (!keeper.lat && row.lat) {
			merged.lat = row.lat;
			merged.lng = row.lng;
		}
		if (!keeper.contactEmail && row.contactEmail) merged.contactEmail = row.contactEmail;
		if (!keeper.contactName && row.contactName) merged.contactName = row.contactName;
		if (!keeper.contactPhone && row.contactPhone) merged.contactPhone = row.contactPhone;
		if (!keeper.registrationUrl && row.registrationUrl)
			merged.registrationUrl = row.registrationUrl;
		if ((!keeper.tags || keeper.tags.length === 0) && row.tags && row.tags.length > 0)
			merged.tags = row.tags;
	}

	if (Object.keys(merged).length > 0) {
		await db.update(eventsTable).set(merged).where(eq(eventsTable.id, keeperId));
	}

	await db.delete(eventsTable).where(inArray(eventsTable.id, mergeIds));

	const [updated] = await db
		.select()
		.from(eventsTable)
		.where(eq(eventsTable.id, keeperId))
		.limit(1);
	if (!updated) return null;
	const event = rowToEventItem(updated);

	// The merge is already committed, so a search outage must not turn it into an
	// error. Try every sync step, log failures, and let the caller point to a reindex.
	let searchSynced = true;
	const syncSteps = [
		() => removeDocuments('events', mergeIds),
		() => indexEvent(event, { strict: true })
	];
	for (const step of syncSteps) {
		try {
			await step();
		} catch (error) {
			searchSynced = false;
			console.error('[events] Search sync failed after merging duplicates', error);
		}
	}
	return { event, searchSynced };
}

/**
 * Get all event rows from DB (for Meilisearch reindex). Includes only published.
 */
export async function getAllEventRowsForIndex(): Promise<EventRow[]> {
	return db.select().from(eventsTable).where(eq(eventsTable.status, 'published'));
}
