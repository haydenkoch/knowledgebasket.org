import { pageTotal } from '$lib/server/page-total';
import { unchangedSince } from '$lib/server/edit-revision';
import { nameWithin } from '$lib/server/name-match';
import { and, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { matchesWords } from '$lib/server/search-fold';
import { db } from '$lib/server/db';
import {
	events,
	funding,
	importedCandidates,
	jobs,
	organizationClaimRequests,
	organizationInvites,
	organizations,
	orgFollows,
	redPagesBusinesses,
	toolboxResources,
	userOrgMemberships,
	venues
} from '$lib/server/db/schema';
import { isAbsoluteHttpUrl, resolveAbsoluteUrl } from '$lib/config/public-assets';
import { stripHtml } from '$lib/utils/format';

export type OrganizationRow = typeof organizations.$inferSelect;
export type OrganizationInsert = typeof organizations.$inferInsert;

export type OrganizationMatchInput = {
	name?: string | null;
	website?: string | null;
	city?: string | null;
	state?: string | null;
	address?: string | null;
	limit?: number;
	/**
	 * Also find records whose whole name is part of this one. For lists a person chooses from:
	 * imports link the best match by themselves, so they leave this off.
	 */
	shorterNames?: boolean;
};

export type OrganizationMatchSuggestion = {
	organization: OrganizationRow;
	score: number;
	reasons: string[];
	usageCount: number;
};

export type OrganizationImpact = {
	organizationId: string;
	events: number;
	funding: number;
	jobs: number;
	redPages: number;
	toolbox: number;
	venues: number;
	total: number;
};

function slugify(name: string): string {
	return (
		name
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '') || 'org'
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

function normalizeAliases(value?: string[] | null): string[] {
	return Array.from(new Set((value ?? []).map((entry) => normalizeText(entry)).filter(Boolean)));
}

function parseAliasesInput(value?: string | string[] | null): string[] {
	if (!value) return [];
	const values = Array.isArray(value) ? value : value.split(/\r?\n|,/);
	return Array.from(new Set(values.map((entry) => entry.trim()).filter(Boolean)));
}

function normalizeOrganizationRow(row: OrganizationRow): OrganizationRow {
	return {
		...row,
		logoUrl: resolveAbsoluteUrl(row.logoUrl) ?? null,
		aliases: row.aliases ?? []
	};
}

function domainFromWebsite(value?: string | null): string | null {
	if (!value) return null;
	try {
		return new URL(value).hostname.replace(/^www\./, '').toLowerCase();
	} catch {
		return null;
	}
}

async function uniqueSlug(base: string): Promise<string> {
	let slug = base.slice(0, 100);
	let n = 0;
	while (true) {
		const existing = await db
			.select({ id: organizations.id })
			.from(organizations)
			.where(eq(organizations.slug, slug))
			.limit(1);
		if (existing.length === 0) return slug;
		n += 1;
		slug = `${base.slice(0, 90)}-${n}`;
	}
}

function buildSearchWhere(search?: string) {
	return matchesWords(search ?? '', [
		organizations.name,
		organizations.website,
		organizations.email,
		sql`array_to_string(${organizations.aliases}, ' ')`
	]);
}

type Location = Pick<OrganizationRow, 'address' | 'city' | 'state' | 'zip' | 'lat' | 'lng'>;

/**
 * A location is one thing: never mix one organization's street with another's city or map
 * point. The kept one's details win, and only a duplicate that agrees with them fills the gaps.
 */
function mergedLocation(keeper: Location, duplicates: Location[]): Partial<Location> {
	const parts = ['address', 'city', 'state', 'zip'] as const;
	const agree = (a: Location, b: Location) =>
		parts.every(
			(part) => !a[part] || !b[part] || normalizeText(a[part]) === normalizeText(b[part])
		);
	const donors = duplicates.filter(
		(row) => agree(keeper, row) && (row.lat != null || parts.some((part) => row[part]))
	);
	const donor = donors.find((row) => row.address) ?? donors[0];
	if (!donor) return {};
	const merged = {
		...keeper,
		...Object.fromEntries(parts.map((part) => [part, keeper[part] || donor[part]]))
	};
	// A map point marks the address it was saved with, so only a row with this address has it.
	const point = [keeper, ...donors].find(
		(row) =>
			row.lat != null &&
			row.lng != null &&
			normalizeText(row.address) === normalizeText(merged.address) &&
			agree(row, merged)
	);
	return {
		address: merged.address,
		city: merged.city,
		state: merged.state,
		zip: merged.zip,
		lat: point?.lat ?? null,
		lng: point?.lng ?? null
	};
}

function mergePreferred<T>(
	current: T | null | undefined,
	incoming: T | null | undefined
): T | null | undefined {
	return current ?? incoming;
}

export async function getOrganizations(opts?: {
	search?: string;
	page?: number;
	limit?: number;
	/** A to Z. Otherwise the most recently changed come first. */
	byName?: boolean;
	/** Also find the ones whose whole name is part of this one, in lower case. */
	nameWithin?: string;
}): Promise<{ orgs: OrganizationRow[]; total: number }> {
	const page = opts?.page ?? 1;
	const limit = opts?.limit ?? 50;
	const offset = (page - 1) * limit;

	const searchWhere = buildSearchWhere(opts?.search);
	const where =
		searchWhere && opts?.nameWithin
			? or(searchWhere, nameWithin(organizations.name, opts.nameWithin))
			: searchWhere;

	const orgs = await db
		.select()
		.from(organizations)
		.where(where)
		.orderBy(
			opts?.byName ? sql`lower(${organizations.name})` : desc(organizations.updatedAt),
			desc(organizations.id)
		)
		.limit(limit)
		.offset(offset);
	const total = await pageTotal(orgs.length, limit, offset, () => db.$count(organizations, where));

	return { orgs: orgs.map((row) => normalizeOrganizationRow(row)), total };
}

export type OrganizationMapPoint = {
	id: string;
	slug: string;
	name: string;
	lat: number;
	lng: number;
	logoUrl: string | null;
	orgType: string | null;
	verified: boolean;
	city: string | null;
	state: string | null;
	description: string | null;
};

export async function getOrganizationMapPoints(opts?: {
	search?: string;
	limit?: number;
}): Promise<OrganizationMapPoint[]> {
	const limit = opts?.limit ?? 500;
	const searchWhere = buildSearchWhere(opts?.search);
	const where = searchWhere
		? and(isNotNull(organizations.lat), isNotNull(organizations.lng), searchWhere)
		: and(isNotNull(organizations.lat), isNotNull(organizations.lng));

	const rows = await db
		.select({
			id: organizations.id,
			slug: organizations.slug,
			name: organizations.name,
			lat: organizations.lat,
			lng: organizations.lng,
			logoUrl: organizations.logoUrl,
			orgType: organizations.orgType,
			verified: organizations.verified,
			city: organizations.city,
			state: organizations.state,
			description: organizations.description
		})
		.from(organizations)
		.where(where)
		.orderBy(organizations.name)
		.limit(limit);

	return rows
		.filter(
			(row): row is typeof row & { lat: number; lng: number } =>
				typeof row.lat === 'number' &&
				typeof row.lng === 'number' &&
				Number.isFinite(row.lat) &&
				Number.isFinite(row.lng)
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
				logoUrl: resolveAbsoluteUrl(row.logoUrl) ?? null,
				orgType: row.orgType ?? null,
				verified: Boolean(row.verified),
				city: row.city ?? null,
				state: row.state ?? null,
				description: truncated
			};
		});
}

export async function getOrganizationById(id: string): Promise<OrganizationRow | null> {
	const [row] = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1);
	return row ? normalizeOrganizationRow(row) : null;
}

export async function getOrganizationBySlug(slug: string): Promise<OrganizationRow | null> {
	const [row] = await db.select().from(organizations).where(eq(organizations.slug, slug)).limit(1);
	return row ? normalizeOrganizationRow(row) : null;
}

/** Every organization, with just what a picker shows. */
export function getOrganizationChoices() {
	return db
		.select({ id: organizations.id, name: organizations.name, city: organizations.city })
		.from(organizations)
		.orderBy(organizations.name);
}

/**
 * The website is rendered as a link on the public organization page, so only
 * web addresses are stored: a `javascript:` or `data:` value would run in a
 * visitor's browser when clicked.
 */
function safeWebsite(data: { website?: string | null }): { website?: string | null } {
	if (!data.website) return {};
	return { website: isAbsoluteHttpUrl(data.website.trim()) ? data.website.trim() : null };
}

export async function createOrganization(
	data: Omit<OrganizationInsert, 'id' | 'slug' | 'createdAt' | 'updatedAt'> & {
		aliases?: string[] | string | null;
	}
): Promise<OrganizationRow> {
	const slug = await uniqueSlug(slugify(data.name));
	const values = {
		...data,
		...safeWebsite(data),
		slug
	};
	const [row] = await db
		.insert(organizations)
		.values({ ...values, aliases: parseAliasesInput(data.aliases) })
		.returning();
	if (!row) throw new Error('Insert did not return row');
	return normalizeOrganizationRow(row);
}

export async function updateOrganization(
	id: string,
	data: Partial<Omit<OrganizationInsert, 'id' | 'createdAt'>> & {
		aliases?: string[] | string | null;
	},
	/** The save applies only while the row is still as this editor loaded it. */
	loadedAt?: Date,
	/** A new name also replaces the old one on this organization's listings. */
	{ nameOnListings = false } = {}
): Promise<(OrganizationRow & { listingsRenamed: number }) | null> {
	const values = {
		...data,
		...safeWebsite(data),
		...(data.aliases !== undefined ? { aliases: parseAliasesInput(data.aliases) } : {})
	};
	return db.transaction(async (tx) => {
		const [before] = await tx
			.select({
				name: organizations.name,
				address: organizations.address,
				city: organizations.city,
				state: organizations.state
			})
			.from(organizations)
			.where(eq(organizations.id, id))
			.for('update');
		// The map pin belongs to the old address. Spaces, capitals and the ZIP don't move a place.
		const moved = (['address', 'city', 'state'] as const).some(
			(part) =>
				before &&
				data[part] !== undefined &&
				normalizeText(data[part]) !== normalizeText(before[part])
		);
		const [row] = await tx
			.update(organizations)
			.set({
				...(moved && { lat: null, lng: null }),
				...values
			})
			.where(
				and(eq(organizations.id, id), loadedAt && unchangedSince(organizations.updatedAt, loadedAt))
			)
			.returning();
		if (!row) return null;
		const listingsRenamed = nameOnListings
			? await renameOnListings(tx, id, before.name, row.name)
			: 0;
		return { ...normalizeOrganizationRow(row), listingsRenamed };
	});
}

/**
 * Listings keep the organization's name as their own text, for hosts and employers that are not
 * in the directory. Where it is exactly the old name it follows the new one; other words stay.
 */
async function renameOnListings(
	tx: Pick<typeof db, 'update'>,
	organizationId: string,
	from: string,
	to: string
): Promise<number> {
	if (from === to) return 0;
	const changed = [
		await tx
			.update(events)
			.set({ hostOrg: to })
			.where(and(eq(events.organizationId, organizationId), eq(events.hostOrg, from)))
			.returning({ id: events.id }),
		await tx
			.update(funding)
			.set({ funderName: to })
			.where(and(eq(funding.organizationId, organizationId), eq(funding.funderName, from)))
			.returning({ id: funding.id }),
		await tx
			.update(jobs)
			.set({ employerName: to })
			.where(and(eq(jobs.organizationId, organizationId), eq(jobs.employerName, from)))
			.returning({ id: jobs.id }),
		await tx
			.update(toolboxResources)
			.set({ sourceName: to })
			.where(
				and(
					eq(toolboxResources.organizationId, organizationId),
					eq(toolboxResources.sourceName, from)
				)
			)
			.returning({ id: toolboxResources.id })
	];
	return changed.flat().length;
}

export async function deleteOrganization(id: string): Promise<boolean> {
	return db.transaction(async (tx) => {
		const result = await tx
			.delete(organizations)
			.where(eq(organizations.id, id))
			.returning({ id: organizations.id });
		// Imports waiting for review remember their matched organization by id.
		await tx
			.update(importedCandidates)
			.set({ normalizedData: sql`${importedCandidates.normalizedData} - 'organization_id'` })
			.where(
				and(
					inArray(importedCandidates.status, ['pending_review', 'needs_info']),
					eq(sql`${importedCandidates.normalizedData}->>'organization_id'`, id)
				)
			);
		return result.length > 0;
	});
}

/** How many listings (and venues, if asked) name each organization, in one query for them all. */
export async function countOrganizationListings(
	ids: string[],
	{ withVenues = false } = {}
): Promise<Record<string, number>> {
	if (!ids.length) return {};
	const tables = [events, funding, jobs, redPagesBusinesses, toolboxResources];
	const linked = (withVenues ? [...tables, venues] : tables).map(
		(table) =>
			sql`select ${table.organizationId} as id from ${table} where ${inArray(table.organizationId, ids)}`
	);
	const rows = await db.execute<{ id: string; count: number }>(
		sql`select id, count(*)::int as count from (${sql.join(linked, sql` union all `)}) linked group by id`
	);
	return Object.fromEntries([...rows].map(({ id, count }) => [id, count]));
}

export async function getOrganizationImpact(id: string): Promise<OrganizationImpact> {
	const count = (table: PgTable & { organizationId: PgColumn }) =>
		sql`(select count(*)::int from ${table} where ${eq(table.organizationId, id)})`;
	const [counts] = await db.execute<Omit<OrganizationImpact, 'organizationId' | 'total'>>(sql`select
		${count(events)} as events,
		${count(funding)} as funding,
		${count(jobs)} as jobs,
		${count(redPagesBusinesses)} as "redPages",
		${count(toolboxResources)} as toolbox,
		${count(venues)} as venues`);
	const total = Object.values(counts!).reduce((sum, listings) => sum + listings, 0);
	return { organizationId: id, ...counts!, total };
}

export async function suggestOrganizationMatches(
	input: OrganizationMatchInput
): Promise<OrganizationMatchSuggestion[]> {
	const normalizedName = normalizeText(input.name);
	const normalizedAddress = normalizeText(input.address);
	const normalizedCity = normalizeText(input.city);
	const normalizedState = normalizeText(input.state);
	const domain = domainFromWebsite(input.website);
	// Search by name alone: no column holds "name website city state" as one
	// phrase, so searching for all of them matched nothing. Scoring uses the rest.
	const { orgs } = await getOrganizations({
		search: input.name || input.website || '',
		nameWithin: input.shorterNames ? normalizedName : undefined,
		limit: Math.max(input.limit ?? 8, 12)
	});

	const suggestions = orgs.flatMap((organization) => {
		let score = 0;
		const reasons: string[] = [];
		const orgName = normalizeText(organization.name);
		const orgAliases = normalizeAliases(organization.aliases);
		const orgDomain = domainFromWebsite(organization.website);
		const orgCity = normalizeText(organization.city);
		const orgState = normalizeText(organization.state);
		const orgAddress = normalizeText(organization.address);

		if (normalizedName && orgName === normalizedName) {
			score += 7;
			reasons.push('Same name');
		} else if (normalizedName && orgAliases.includes(normalizedName)) {
			score += 6;
			reasons.push('Matches an alternate name');
		} else if (
			normalizedName &&
			(orgName.includes(normalizedName) || normalizedName.includes(orgName))
		) {
			score += 4;
			reasons.push('Very similar name');
		}

		if (domain && orgDomain === domain) {
			score += 5;
			reasons.push('Same website domain');
		}

		if (normalizedCity && orgCity && normalizedCity === orgCity) {
			score += 2;
			reasons.push('Same city');
		}

		if (normalizedState && orgState && normalizedState === orgState) {
			score += 1;
			reasons.push('Same state');
		}

		if (normalizedAddress && orgAddress && normalizedAddress === orgAddress) {
			score += 3;
			reasons.push('Same address');
		}

		return score > 0 ? [{ organization, score, reasons }] : [];
	});
	const usage = await countOrganizationListings(
		suggestions.map(({ organization }) => organization.id),
		{ withVenues: true }
	);

	return suggestions
		.map((entry) => ({ ...entry, usageCount: usage[entry.organization.id] ?? 0 }))
		.sort((left, right) => right.score - left.score || right.usageCount - left.usageCount)
		.slice(0, input.limit ?? 6);
}

export async function mergeOrganizations(
	keeperId: string,
	mergeIds: string[]
): Promise<OrganizationRow | null> {
	const ids = Array.from(new Set(mergeIds.filter((id) => id && id !== keeperId)));
	if (ids.length === 0) return getOrganizationById(keeperId);

	return db.transaction(async (tx) => {
		// Accepting an invite and approving a claim lock the organization first too, so no one
		// joins one of these while its members move.
		await tx
			.select({ id: organizations.id })
			.from(organizations)
			.where(inArray(organizations.id, [keeperId, ...ids]))
			.orderBy(organizations.id)
			.for('no key update');
		const [keeperRaw] = await tx
			.select()
			.from(organizations)
			.where(eq(organizations.id, keeperId))
			.limit(1);
		if (!keeperRaw) return null;
		const keeper = normalizeOrganizationRow(keeperRaw);

		const mergeRows = (
			await tx.select().from(organizations).where(inArray(organizations.id, ids))
		).map((row) => normalizeOrganizationRow(row));
		if (mergeRows.length === 0) return keeper;

		const nextAliases = Array.from(
			new Set(
				[
					...parseAliasesInput(keeper.aliases),
					...mergeRows.flatMap((row) => [row.name, ...parseAliasesInput(row.aliases)])
				].filter(Boolean)
			)
		).filter((alias) => normalizeText(alias) !== normalizeText(keeper.name));

		const mergedValues = {
			description: mergePreferred(
				keeper.description,
				mergeRows.find((row) => row.description)?.description
			),
			website: mergePreferred(keeper.website, mergeRows.find((row) => row.website)?.website),
			email: mergePreferred(keeper.email, mergeRows.find((row) => row.email)?.email),
			phone: mergePreferred(keeper.phone, mergeRows.find((row) => row.phone)?.phone),
			logoUrl: mergePreferred(keeper.logoUrl, mergeRows.find((row) => row.logoUrl)?.logoUrl),
			orgType: mergePreferred(keeper.orgType, mergeRows.find((row) => row.orgType)?.orgType),
			region: mergePreferred(keeper.region, mergeRows.find((row) => row.region)?.region),
			...mergedLocation(keeper, mergeRows),
			tribalAffiliation: mergePreferred(
				keeper.tribalAffiliation,
				mergeRows.find((row) => row.tribalAffiliation)?.tribalAffiliation
			),
			// undefined leaves the kept organization's own value in place.
			tribalAffiliations: keeper.tribalAffiliations?.length
				? undefined
				: mergeRows.find((row) => row.tribalAffiliations?.length)?.tribalAffiliations,
			orgTypes: keeper.orgTypes?.length
				? undefined
				: mergeRows.find((row) => row.orgTypes?.length)?.orgTypes,
			socialLinks: Object.keys(keeper.socialLinks ?? {}).length
				? undefined
				: mergeRows.find((row) => Object.keys(row.socialLinks ?? {}).length)?.socialLinks,
			aliases: nextAliases
		};

		await tx.update(organizations).set(mergedValues).where(eq(organizations.id, keeperId));
		for (const row of mergeRows) await renameOnListings(tx, row.id, row.name, keeper.name);
		await tx
			.update(venues)
			.set({ organizationId: keeperId })
			.where(inArray(venues.organizationId, ids));
		await tx
			.update(events)
			.set({ organizationId: keeperId })
			.where(inArray(events.organizationId, ids));
		await tx
			.update(funding)
			.set({ organizationId: keeperId })
			.where(inArray(funding.organizationId, ids));
		await tx
			.update(jobs)
			.set({ organizationId: keeperId })
			.where(inArray(jobs.organizationId, ids));
		await tx
			.update(redPagesBusinesses)
			.set({ organizationId: keeperId })
			.where(inArray(redPagesBusinesses.organizationId, ids));
		await tx
			.update(toolboxResources)
			.set({ organizationId: keeperId })
			.where(inArray(toolboxResources.organizationId, ids));
		// Deleting an organization cascades to these rows, so move them first.
		// A user keeps one membership or follow: the kept organization's row wins, with the higher
		// role of the two when both are active. A removal on either side never changes the other.
		// Locked first, so a removal happening now either counts here or waits for the merge.
		// In id order, as accepting an invite locks them.
		await tx
			.select({ id: userOrgMemberships.id })
			.from(userOrgMemberships)
			.where(inArray(userOrgMemberships.organizationId, [keeperId, ...ids]))
			.orderBy(userOrgMemberships.id)
			.for('update');
		for (const id of ids) {
			for (const [role, lower] of [
				['admin', ['editor']],
				['owner', ['editor', 'admin']]
			] as const) {
				const holders = tx
					.select({ userId: userOrgMemberships.userId })
					.from(userOrgMemberships)
					.where(
						and(
							eq(userOrgMemberships.organizationId, id),
							eq(userOrgMemberships.status, 'active'),
							eq(userOrgMemberships.role, role)
						)
					);
				await tx
					.update(userOrgMemberships)
					.set({ role })
					.where(
						and(
							eq(userOrgMemberships.organizationId, keeperId),
							eq(userOrgMemberships.status, 'active'),
							inArray(userOrgMemberships.role, lower),
							inArray(userOrgMemberships.userId, holders)
						)
					);
			}
			for (const table of [userOrgMemberships, orgFollows]) {
				const keptUsers = tx
					.select({ userId: table.userId })
					.from(table)
					.where(eq(table.organizationId, keeperId));
				await tx
					.delete(table)
					.where(and(eq(table.organizationId, id), inArray(table.userId, keptUsers)));
				await tx
					.update(table)
					.set({ organizationId: keeperId })
					.where(eq(table.organizationId, id));
			}
		}
		await tx
			.update(organizationClaimRequests)
			.set({ organizationId: keeperId })
			.where(inArray(organizationClaimRequests.organizationId, ids));
		await tx
			.update(organizationInvites)
			.set({ organizationId: keeperId })
			.where(inArray(organizationInvites.organizationId, ids));
		// Imports waiting for review remember their matched organization by id.
		await tx
			.update(importedCandidates)
			.set({
				normalizedData: sql`jsonb_set(${importedCandidates.normalizedData}, '{organization_id}', to_jsonb(${keeperId}::text))`
			})
			.where(inArray(sql`${importedCandidates.normalizedData}->>'organization_id'`, ids));
		await tx.delete(organizations).where(inArray(organizations.id, ids));

		const [updated] = await tx
			.select()
			.from(organizations)
			.where(eq(organizations.id, keeperId))
			.limit(1);
		return updated ? normalizeOrganizationRow(updated) : keeper;
	});
}
