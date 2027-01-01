import { pageTotal } from '$lib/server/page-total';
import { unchangedSince } from '$lib/server/edit-revision';
import { nameWithin } from '$lib/server/name-match';
import { and, desc, eq, gte, inArray, isNotNull, lte, or, sql } from 'drizzle-orm';
import { matchesWords } from '$lib/server/search-fold';
import { db } from '$lib/server/db';
import { events, importedCandidates, venues } from '$lib/server/db/schema';
import { resolveAbsoluteUrl } from '$lib/config/public-assets';
import { stripHtml } from '$lib/utils/format';

export type GeoFilter = {
	lat: number;
	lng: number;
	radiusMiles: number;
};

const EARTH_RADIUS_MI = 3958.7613;

function toRadians(deg: number): number {
	return (deg * Math.PI) / 180;
}

export function haversineMiles(aLat: number, aLng: number, bLat: number, bLng: number): number {
	const dLat = toRadians(bLat - aLat);
	const dLng = toRadians(bLng - aLng);
	const lat1 = toRadians(aLat);
	const lat2 = toRadians(bLat);
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
	return 2 * EARTH_RADIUS_MI * Math.asin(Math.sqrt(h));
}

/**
 * Returns a lat/lng bounding box that inscribes a circle of `radiusMiles`
 * around the given center. Used as a cheap SQL prefilter before the precise
 * haversine refinement in JS.
 */
function boundingBox(center: GeoFilter): {
	minLat: number;
	maxLat: number;
	minLng: number;
	maxLng: number;
} {
	const latDelta = center.radiusMiles / 69; // ~69 mi per degree of latitude
	const lngDelta = center.radiusMiles / (69 * Math.max(Math.cos(toRadians(center.lat)), 0.000001));
	return {
		minLat: center.lat - latDelta,
		maxLat: center.lat + latDelta,
		minLng: center.lng - lngDelta,
		maxLng: center.lng + lngDelta
	};
}

function buildGeoBoundingBoxWhere(geo?: GeoFilter) {
	if (!geo) return undefined;
	const box = boundingBox(geo);
	return and(
		isNotNull(venues.lat),
		isNotNull(venues.lng),
		gte(venues.lat, box.minLat),
		lte(venues.lat, box.maxLat),
		gte(venues.lng, box.minLng),
		lte(venues.lng, box.maxLng)
	);
}

export type VenueRow = typeof venues.$inferSelect;
export type VenueInsert = typeof venues.$inferInsert;

export type VenueMatchInput = {
	name?: string | null;
	address?: string | null;
	city?: string | null;
	state?: string | null;
	organizationId?: string | null;
	limit?: number;
	/**
	 * Also find records whose whole name is part of this one. For lists a person chooses from:
	 * imports link the best match by themselves, so they leave this off.
	 */
	shorterNames?: boolean;
};

export type VenueMatchSuggestion = {
	venue: VenueRow;
	score: number;
	reasons: string[];
	eventCount: number;
};

export type VenueImpact = {
	venueId: string;
	events: number;
};

function slugify(name: string): string {
	return (
		name
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '') || 'venue'
	);
}

function normalizeText(value?: string | null): string {
	return (value ?? '')
		.trim()
		.toLowerCase()
		.replace(/&/g, ' and ')
		.replace(/[^a-z0-9]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

function parseAliasesInput(value?: string | string[] | null): string[] {
	if (!value) return [];
	const values = Array.isArray(value) ? value : value.split(/\r?\n|,/);
	return Array.from(new Set(values.map((entry) => entry.trim()).filter(Boolean)));
}

function normalizeVenueRow(row: VenueRow): VenueRow {
	return {
		...row,
		imageUrl: resolveAbsoluteUrl(row.imageUrl) ?? null,
		aliases: row.aliases ?? []
	};
}

function buildSearchWhere(search?: string) {
	return matchesWords(search ?? '', [
		venues.name,
		venues.address,
		venues.city,
		venues.state,
		sql`array_to_string(${venues.aliases}, ' ')`
	]);
}

async function uniqueSlug(base: string): Promise<string> {
	let slug = base.slice(0, 100);
	let n = 0;
	while (true) {
		const existing = await db
			.select({ id: venues.id })
			.from(venues)
			.where(eq(venues.slug, slug))
			.limit(1);
		if (existing.length === 0) return slug;
		n += 1;
		slug = `${base.slice(0, 90)}-${n}`;
	}
}

export async function getVenues(opts?: {
	search?: string;
	page?: number;
	limit?: number;
	/** A to Z. Otherwise the most recently changed come first. */
	byName?: boolean;
	/** Also find the ones whose whole name is part of this one, in lower case. */
	nameWithin?: string;
	geo?: GeoFilter;
}): Promise<{ venues: VenueRow[]; total: number }> {
	const page = opts?.page ?? 1;
	const limit = opts?.limit ?? 50;

	const named = buildSearchWhere(opts?.search);
	const searchWhere =
		named && opts?.nameWithin ? or(named, nameWithin(venues.name, opts.nameWithin)) : named;
	const geoWhere = buildGeoBoundingBoxWhere(opts?.geo);
	const where = geoWhere && searchWhere ? and(geoWhere, searchWhere) : (geoWhere ?? searchWhere);

	// Geo path: load a generous slice of the bounding box, refine in JS by
	// precise haversine distance, then paginate.
	if (opts?.geo) {
		const rows = await db.select().from(venues).where(where).orderBy(venues.name).limit(1500);

		const geo = opts.geo;
		const withDistance = rows
			.map((row) => normalizeVenueRow(row))
			.map((row) => ({
				row,
				distance:
					row.lat != null && row.lng != null
						? haversineMiles(geo.lat, geo.lng, row.lat, row.lng)
						: Number.POSITIVE_INFINITY
			}))
			.filter((entry) => entry.distance <= geo.radiusMiles)
			.sort((a, b) => a.distance - b.distance);

		const total = withDistance.length;
		const offset = (page - 1) * limit;
		const slice = withDistance.slice(offset, offset + limit).map((entry) => entry.row);
		return { venues: slice, total };
	}

	const offset = (page - 1) * limit;

	const rows = await db
		.select()
		.from(venues)
		.where(where)
		.orderBy(opts?.byName ? sql`lower(${venues.name})` : desc(venues.updatedAt), desc(venues.id))
		.limit(limit)
		.offset(offset);
	const total = await pageTotal(rows.length, limit, offset, () => db.$count(venues, where));

	return { venues: rows.map((row) => normalizeVenueRow(row)), total };
}

export type VenueMapPoint = {
	id: string;
	slug: string;
	name: string;
	lat: number;
	lng: number;
	imageUrl: string | null;
	venueType: string | null;
	city: string | null;
	state: string | null;
	address: string | null;
	description: string | null;
};

export async function getVenueMapPoints(opts?: {
	search?: string;
	limit?: number;
	geo?: GeoFilter;
}): Promise<VenueMapPoint[]> {
	const limit = opts?.limit ?? 500;
	const searchWhere = buildSearchWhere(opts?.search);
	const geoWhere = buildGeoBoundingBoxWhere(opts?.geo);
	const baseNonNull = and(isNotNull(venues.lat), isNotNull(venues.lng));
	const where = geoWhere
		? searchWhere
			? and(geoWhere, searchWhere)
			: geoWhere
		: searchWhere
			? and(baseNonNull, searchWhere)
			: baseNonNull;

	const rows = await db
		.select({
			id: venues.id,
			slug: venues.slug,
			name: venues.name,
			lat: venues.lat,
			lng: venues.lng,
			imageUrl: venues.imageUrl,
			venueType: venues.venueType,
			city: venues.city,
			state: venues.state,
			address: venues.address,
			description: venues.description
		})
		.from(venues)
		.where(where)
		.orderBy(venues.name)
		.limit(limit);

	const geo = opts?.geo;
	return rows
		.filter(
			(row): row is typeof row & { lat: number; lng: number } =>
				typeof row.lat === 'number' &&
				typeof row.lng === 'number' &&
				Number.isFinite(row.lat) &&
				Number.isFinite(row.lng)
		)
		.filter((row) =>
			geo ? haversineMiles(geo.lat, geo.lng, row.lat, row.lng) <= geo.radiusMiles : true
		)
		.map((row) => {
			const cleaned = row.description ? stripHtml(row.description).trim() : '';
			const truncated =
				cleaned.length > 160 ? `${cleaned.slice(0, 157).trimEnd()}…` : cleaned || null;
			return {
				id: row.id,
				slug: row.slug,
				name: row.name,
				lat: row.lat,
				lng: row.lng,
				imageUrl: resolveAbsoluteUrl(row.imageUrl) ?? null,
				venueType: row.venueType ?? null,
				city: row.city ?? null,
				state: row.state ?? null,
				address: row.address ?? null,
				description: truncated
			};
		});
}

export async function getVenueById(id: string): Promise<VenueRow | null> {
	const [row] = await db.select().from(venues).where(eq(venues.id, id)).limit(1);
	return row ? normalizeVenueRow(row) : null;
}

export async function getVenueBySlug(slug: string): Promise<VenueRow | null> {
	const [row] = await db.select().from(venues).where(eq(venues.slug, slug)).limit(1);
	return row ? normalizeVenueRow(row) : null;
}

export async function getVenuesByOrganizationId(organizationId: string): Promise<VenueRow[]> {
	const rows = await db
		.select()
		.from(venues)
		.where(eq(venues.organizationId, organizationId))
		.orderBy(venues.name);

	return rows.map((row) => normalizeVenueRow(row));
}

/** Every venue, with just what a picker shows. */
export function getVenueChoices() {
	return db
		.select({ id: venues.id, name: venues.name, city: venues.city, address: venues.address })
		.from(venues)
		.orderBy(venues.name);
}

export async function createVenue(
	data: Omit<VenueInsert, 'id' | 'slug' | 'createdAt' | 'updatedAt'> & {
		aliases?: string[] | string | null;
	}
): Promise<VenueRow> {
	const slug = await uniqueSlug(slugify(data.name));
	const values = {
		...data,
		slug
	};
	const [row] = await db
		.insert(venues)
		.values({ ...values, aliases: parseAliasesInput(data.aliases) })
		.returning();
	if (!row) throw new Error('Insert did not return row');
	return normalizeVenueRow(row);
}

export async function updateVenue(
	id: string,
	data: Partial<Omit<VenueInsert, 'id' | 'createdAt'>> & {
		aliases?: string[] | string | null;
	},
	/** The save applies only while the row is still as this editor loaded it. */
	loadedAt?: Date
): Promise<
	(VenueRow & { listingsRenamed: number; listingsMoved: number; pinRemoved: boolean }) | null
> {
	const values = {
		...data,
		...(data.aliases !== undefined ? { aliases: parseAliasesInput(data.aliases) } : {})
	};
	return db.transaction(async (tx) => {
		const [before] = await tx
			.select({
				name: venues.name,
				address: venues.address,
				city: venues.city,
				state: venues.state,
				lat: venues.lat
			})
			.from(venues)
			.where(eq(venues.id, id))
			.for('update');
		// The map pin belongs to the old address. Spaces, capitals and the ZIP don't move a place.
		const moved = (['address', 'city', 'state'] as const).some(
			(part) =>
				before &&
				data[part] !== undefined &&
				normalizeText(data[part]) !== normalizeText(before[part])
		);
		const saving = {
			...(moved && { lat: null, lng: null }),
			...values
		};
		const [row] = await tx
			.update(venues)
			.set(saving)
			.where(and(eq(venues.id, id), loadedAt && unchangedSince(venues.updatedAt, loadedAt)))
			.returning();
		if (!row) return null;
		return {
			...normalizeVenueRow(row),
			listingsRenamed: await renameOnEvents(tx, id, before.name, row.name),
			listingsMoved: await moveEvents(tx, id, before.address, row.address),
			pinRemoved: before.lat !== null && row.lat === null
		};
	});
}

/** Choosing a venue copies its name to the event. Where it is still exactly that, it follows. */
async function renameOnEvents(
	tx: Pick<typeof db, 'update'>,
	venueId: string,
	from: string,
	to: string
): Promise<number> {
	if (from === to) return 0;
	const changed = await tx
		.update(events)
		.set({ location: to })
		.where(and(eq(events.venueId, venueId), eq(events.location, from)))
		.returning({ id: events.id });
	return changed.length;
}

/** Events still to come that show exactly the old street address get the new one. */
async function moveEvents(
	tx: Pick<typeof db, 'update'>,
	venueId: string,
	from: string | null,
	to: string | null
): Promise<number> {
	if (!from || !to || from === to) return 0;
	const changed = await tx
		.update(events)
		.set({ address: to })
		.where(
			and(
				eq(events.venueId, venueId),
				eq(events.address, from),
				sql`coalesce(${events.endDate}, ${events.startDate}) > now() - interval '1 day'`
			)
		)
		.returning({ id: events.id });
	return changed.length;
}

export async function deleteVenue(id: string): Promise<boolean> {
	return db.transaction(async (tx) => {
		const result = await tx.delete(venues).where(eq(venues.id, id)).returning({ id: venues.id });
		// Imports waiting for review remember their matched venue by id.
		await tx
			.update(importedCandidates)
			.set({ normalizedData: sql`${importedCandidates.normalizedData} - 'venue_id'` })
			.where(
				and(
					inArray(importedCandidates.status, ['pending_review', 'needs_info']),
					eq(sql`${importedCandidates.normalizedData}->>'venue_id'`, id)
				)
			);
		return result.length > 0;
	});
}

/** How many events name each venue, in one query for a whole page of the list. */
export async function countVenueEvents(ids: string[]): Promise<Record<string, number>> {
	if (!ids.length) return {};
	const rows = await db
		.select({ id: events.venueId, count: sql<number>`count(*)::int` })
		.from(events)
		.where(inArray(events.venueId, ids))
		.groupBy(events.venueId);
	return Object.fromEntries(rows.map(({ id, count }) => [id, count]));
}

export async function getVenueImpact(id: string): Promise<VenueImpact> {
	const [result] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(events)
		.where(eq(events.venueId, id));
	return {
		venueId: id,
		events: result?.count ?? 0
	};
}

export async function suggestVenueMatches(input: VenueMatchInput): Promise<VenueMatchSuggestion[]> {
	const normalizedName = normalizeText(input.name);
	const normalizedAddress = normalizeText(input.address);
	const normalizedCity = normalizeText(input.city);
	const normalizedState = normalizeText(input.state);
	// Search by name alone: no column holds "name address city state" as one
	// phrase, so searching for all of them matched nothing. Scoring uses the rest.
	const { venues: rows } = await getVenues({
		search: input.name || input.address || '',
		nameWithin: input.shorterNames ? normalizedName : undefined,
		limit: Math.max(input.limit ?? 8, 12)
	});

	const suggestions = rows.flatMap((venue) => {
		let score = 0;
		const reasons: string[] = [];
		const venueName = normalizeText(venue.name);
		const venueAddress = normalizeText(venue.address);
		const venueCity = normalizeText(venue.city);
		const venueState = normalizeText(venue.state);
		const venueAliases = parseAliasesInput(venue.aliases).map((entry) => normalizeText(entry));

		if (normalizedName && venueName === normalizedName) {
			score += 7;
			reasons.push('Same venue name');
		} else if (normalizedName && venueAliases.includes(normalizedName)) {
			score += 6;
			reasons.push('Matches an alternate venue name');
		} else if (
			normalizedName &&
			(venueName.includes(normalizedName) || normalizedName.includes(venueName))
		) {
			score += 4;
			reasons.push('Very similar venue name');
		}

		if (normalizedAddress && venueAddress && normalizedAddress === venueAddress) {
			score += 5;
			reasons.push('Same address');
		}

		if (normalizedCity && venueCity && normalizedCity === venueCity) {
			score += 2;
			reasons.push('Same city');
		}

		if (normalizedState && venueState && normalizedState === venueState) {
			score += 1;
			reasons.push('Same state');
		}

		if (input.organizationId && venue.organizationId === input.organizationId) {
			score += 3;
			reasons.push('Linked to the same organization');
		}

		return score > 0 ? [{ venue, score, reasons }] : [];
	});
	const eventCounts = await countVenueEvents(suggestions.map(({ venue }) => venue.id));

	return suggestions
		.map((entry) => ({ ...entry, eventCount: eventCounts[entry.venue.id] ?? 0 }))
		.sort((left, right) => right.score - left.score || right.eventCount - left.eventCount)
		.slice(0, input.limit ?? 6);
}

export async function mergeVenues(keeperId: string, mergeIds: string[]): Promise<VenueRow | null> {
	const ids = Array.from(new Set(mergeIds.filter((id) => id && id !== keeperId)));
	if (ids.length === 0) return getVenueById(keeperId);

	return db.transaction(async (tx) => {
		const [keeperRaw] = await tx.select().from(venues).where(eq(venues.id, keeperId)).limit(1);
		if (!keeperRaw) return null;
		const keeper = normalizeVenueRow(keeperRaw);

		const mergeRows = (await tx.select().from(venues).where(inArray(venues.id, ids))).map((row) =>
			normalizeVenueRow(row)
		);
		if (mergeRows.length === 0) return keeper;

		const nextAliases = Array.from(
			new Set(
				[
					...parseAliasesInput(keeper.aliases),
					...mergeRows.flatMap((row) => [row.name, ...parseAliasesInput(row.aliases)])
				].filter(Boolean)
			)
		).filter((alias) => normalizeText(alias) !== normalizeText(keeper.name));

		// A location is one thing: never mix one venue's street with another's city
		// or map point. The kept venue's own address wins; an empty one takes the
		// whole location of the first duplicate that has a street address.
		const donor = keeper.address ? null : mergeRows.find((row) => row.address);
		const sameAddress = (row: VenueRow) =>
			normalizeText(row.address ?? '') === normalizeText(keeper.address ?? '');
		const point = keeper.address
			? (mergeRows.find((row) => row.lat != null && row.lng != null && sameAddress(row)) ?? null)
			: null;
		const location = keeper.address
			? {
					address: keeper.address,
					city: keeper.city,
					state: keeper.state,
					zip: keeper.zip,
					lat: keeper.lat ?? point?.lat ?? null,
					lng: keeper.lng ?? point?.lng ?? null
				}
			: donor
				? {
						address: donor.address,
						city: donor.city,
						state: donor.state,
						zip: donor.zip,
						lat: donor.lat,
						lng: donor.lng
					}
				: {};

		await tx
			.update(venues)
			.set({
				description:
					keeper.description ?? mergeRows.find((row) => row.description)?.description ?? null,
				address: keeper.address ?? mergeRows.find((row) => row.address)?.address ?? null,
				city: keeper.city ?? mergeRows.find((row) => row.city)?.city ?? null,
				state: keeper.state ?? mergeRows.find((row) => row.state)?.state ?? null,
				zip: keeper.zip ?? mergeRows.find((row) => row.zip)?.zip ?? null,
				lat: keeper.lat ?? mergeRows.find((row) => row.lat != null)?.lat ?? null,
				lng: keeper.lng ?? mergeRows.find((row) => row.lng != null)?.lng ?? null,
				website: keeper.website ?? mergeRows.find((row) => row.website)?.website ?? null,
				imageUrl: keeper.imageUrl ?? mergeRows.find((row) => row.imageUrl)?.imageUrl ?? null,
				venueType: keeper.venueType ?? mergeRows.find((row) => row.venueType)?.venueType ?? null,
				organizationId:
					keeper.organizationId ??
					mergeRows.find((row) => row.organizationId)?.organizationId ??
					null,
				aliases: nextAliases,
				...location
			})
			.where(eq(venues.id, keeperId));

		for (const row of mergeRows) {
			await renameOnEvents(tx, row.id, row.name, keeper.name);
			await moveEvents(tx, row.id, row.address, location.address ?? null);
		}
		await tx.update(events).set({ venueId: keeperId }).where(inArray(events.venueId, ids));
		// Imports waiting for review remember their matched venue by id.
		await tx
			.update(importedCandidates)
			.set({
				normalizedData: sql`jsonb_set(${importedCandidates.normalizedData}, '{venue_id}', to_jsonb(${keeperId}::text))`
			})
			.where(inArray(sql`${importedCandidates.normalizedData}->>'venue_id'`, ids));
		await tx.delete(venues).where(inArray(venues.id, ids));

		const [updated] = await tx.select().from(venues).where(eq(venues.id, keeperId)).limit(1);
		return updated ? normalizeVenueRow(updated) : keeper;
	});
}
