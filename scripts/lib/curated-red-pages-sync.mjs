import { randomUUID } from 'crypto';
import {
	CURATED_RED_PAGES_SOURCE,
	CURATED_RED_PAGES_VERIFIED_AT,
	curatedRedPages
} from '../data/red-pages-curated.mjs';

/** @param {string | null | undefined} value */
function toDate(value) {
	if (!value) return null;
	return new Date(`${value}T00:00:00.000Z`);
}

/** @param {any} record */
function buildAdminNotes(record) {
	const lines = [
		`Curated Red Pages listing audited on ${CURATED_RED_PAGES_VERIFIED_AT}.`,
		record.verified
			? 'Official business presence verified from current public sources.'
			: 'Listing strengthened from current public sources, but some details remain lightly verified.'
	];

	for (const [index, url] of (record.sourceUrls ?? []).entries()) {
		lines.push(`Source ${index + 1}: ${url}`);
	}

	if (record.verificationNotes) {
		lines.push(`Notes: ${record.verificationNotes}`);
	}

	return lines.join('\n');
}

/** @param {any} record */
function toRedPagesRow(record, publishedAt = new Date()) {
	return {
		id: randomUUID(),
		slug: record.slug,
		name: record.name,
		description: record.description ?? null,
		organization_id: record.organizationId ?? null,
		owner_name: record.ownerName ?? null,
		service_type: record.serviceType ?? null,
		service_types: record.serviceTypes ?? [],
		service_area: record.serviceArea ?? null,
		tags: record.tags ?? [],
		tribal_affiliation: record.tribalAffiliation ?? null,
		tribal_affiliations: record.tribalAffiliations ?? [],
		ownership_identity: record.ownershipIdentity ?? [],
		website: record.website ?? null,
		email: record.email ?? null,
		phone: record.phone ?? null,
		address: record.address ?? null,
		city: record.city ?? null,
		state: record.state ?? null,
		zip: record.zip ?? null,
		lat: record.lat ?? null,
		lng: record.lng ?? null,
		region: record.region ?? null,
		business_hours: record.businessHours ?? [],
		logo_url: record.logoUrl ?? null,
		image_url: record.imageUrl ?? null,
		image_urls: record.imageUrls ?? [],
		certifications: record.certifications ?? [],
		social_links: record.socialLinks ?? {},
		status: 'published',
		source: CURATED_RED_PAGES_SOURCE,
		featured: record.featured ?? false,
		unlisted: record.unlisted ?? false,
		published_at: publishedAt,
		admin_notes: buildAdminNotes(record),
		submitted_by_id: null,
		reviewed_by_id: null,
		verified: record.verified ?? false,
		verified_at: record.verified ? toDate(CURATED_RED_PAGES_VERIFIED_AT) : null
	};
}

/**
 * Adds the curated records that are missing and removes old sample rows.
 *
 * @param {import('postgres').Sql} sql
 * @param {{ prune?: boolean; publishedAt?: Date }} [opts]
 */
export async function syncCuratedRedPages(sql, opts = {}) {
	const prune = opts.prune ?? true;
	const publishedAt = opts.publishedAt ?? new Date();
	const summary = {
		total: curatedRedPages.length,
		created: 0,
		kept: 0,
		deleted: 0,
		/** @type {{ slug: string; source: string; title?: string; name?: string }[]} */
		removed: []
	};

	const existingRows = await sql`
		SELECT id, slug, source, name, status
		FROM red_pages_businesses
	`;
	const existingSlugs = new Set(existingRows.map((row) => row.slug));
	// Staff can change a listing's address, so its name counts too.
	const existingNames = new Set(
		existingRows.filter((row) => row.source === CURATED_RED_PAGES_SOURCE).map((row) => row.name)
	);
	const curatedSlugs = new Set(curatedRedPages.map((record) => record.slug));

	for (const record of curatedRedPages) {
		// A listing already here belongs to staff: a rerun must not undo an edit or a takedown.
		if (existingSlugs.has(record.slug) || existingNames.has(record.name)) {
			summary.kept += 1;
			continue;
		}
		const row = toRedPagesRow(record, publishedAt);
		await sql`
			INSERT INTO red_pages_businesses (
				id, slug, name, description, organization_id, owner_name,
				service_type, service_types, service_area, tags,
				tribal_affiliation, tribal_affiliations, ownership_identity,
				website, email, phone, address, city, state, zip,
				lat, lng, region, business_hours,
				logo_url, image_url, image_urls, certifications, social_links,
				status, source, featured, unlisted, published_at, admin_notes,
				submitted_by_id, reviewed_by_id, verified, verified_at
			)
			VALUES (
				${row.id}, ${row.slug}, ${row.name}, ${row.description}, ${row.organization_id}, ${row.owner_name},
				${row.service_type}, ${row.service_types}, ${row.service_area}, ${row.tags},
				${row.tribal_affiliation}, ${row.tribal_affiliations}, ${row.ownership_identity},
				${row.website}, ${row.email}, ${row.phone}, ${row.address}, ${row.city}, ${row.state}, ${row.zip},
				${row.lat}, ${row.lng}, ${row.region}, ${row.business_hours},
				${row.logo_url}, ${row.image_url}, ${row.image_urls}, ${row.certifications}, ${row.social_links},
				${row.status}, ${row.source}, ${row.featured}, ${row.unlisted}, ${row.published_at}, ${row.admin_notes},
				${row.submitted_by_id}, ${row.reviewed_by_id}, ${row.verified}, ${row.verified_at}
			)
			ON CONFLICT (slug) DO NOTHING
		`;

		summary.created += 1;
	}

	if (prune) {
		for (const row of existingRows) {
			if (curatedSlugs.has(row.slug)) continue;
			if (row.status !== 'published') continue;
			if (row.source !== 'seed') continue;

			await sql`
				DELETE FROM red_pages_businesses
				WHERE id = ${row.id}
			`;
			summary.deleted += 1;
			summary.removed.push({
				slug: row.slug,
				name: row.name,
				source: row.source
			});
		}
	}

	return summary;
}
