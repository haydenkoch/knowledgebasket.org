import { randomUUID } from 'crypto';
import {
	CURATED_FUNDING_SOURCE,
	CURATED_FUNDING_VERIFIED_AT,
	curatedCaliforniaFunding
} from '../data/california-tribal-funding.mjs';

/** @param {string | null | undefined} value */
function toDate(value) {
	if (!value) return null;
	return new Date(`${value}T00:00:00.000Z`);
}

/** @param {any} record */
function buildAdminNotes(record) {
	const lines = [
		`Curated California tribal funding record verified on ${CURATED_FUNDING_VERIFIED_AT}.`,
		`Official source page: ${record.sourceUrl}`
	];

	if (record.applicationUrl && record.applicationUrl !== record.sourceUrl) {
		lines.push(`Official application path: ${record.applicationUrl}`);
	}

	return lines.join('\n');
}

/** @param {any} record */
function toFundingRow(record, publishedAt = new Date()) {
	return {
		id: randomUUID(),
		slug: record.slug,
		title: record.title,
		description: record.description ?? null,
		funder_name: record.funderName ?? null,
		funding_type: record.fundingType ?? null,
		funding_types: record.fundingTypes ?? [],
		eligibility_type: record.eligibilityType ?? null,
		eligibility_types: record.eligibilityTypes ?? [],
		focus_areas: record.focusAreas ?? [],
		tags: record.tags ?? [],
		application_status: record.applicationStatus,
		open_date: toDate(record.openDate),
		deadline: toDate(record.deadline),
		award_date: toDate(record.awardDate),
		funding_cycle_notes: record.fundingCycleNotes ?? null,
		is_recurring: record.isRecurring ?? false,
		recurring_schedule: record.recurringSchedule ?? null,
		amount_min: record.amountMin ?? null,
		amount_max: record.amountMax ?? null,
		amount_description: record.amountDescription ?? null,
		funding_term: record.fundingTerm ?? null,
		match_required: record.matchRequired ?? false,
		match_requirements: record.matchRequirements ?? null,
		eligible_costs: record.eligibleCosts ?? null,
		region: record.region ?? null,
		geographic_restrictions: record.geographicRestrictions ?? null,
		apply_url: record.applicationUrl ?? record.sourceUrl ?? null,
		contact_email: record.contactEmail ?? null,
		contact_name: record.contactName ?? null,
		contact_phone: record.contactPhone ?? null,
		image_url: null,
		image_urls: [],
		status: 'published',
		source: CURATED_FUNDING_SOURCE,
		featured: false,
		unlisted: false,
		published_at: publishedAt,
		admin_notes: buildAdminNotes(record),
		submitted_by_id: null,
		reviewed_by_id: null
	};
}

/**
 * Adds the curated records that are missing and removes old sample rows.
 *
 * @param {import('postgres').Sql} sql
 * @param {{ prune?: boolean; publishedAt?: Date }} [opts]
 */
export async function syncCuratedFunding(sql, opts = {}) {
	const prune = opts.prune ?? true;
	const publishedAt = opts.publishedAt ?? new Date();
	const summary = {
		total: curatedCaliforniaFunding.length,
		created: 0,
		kept: 0,
		deleted: 0,
		/** @type {{ slug: string; source: string; title?: string; name?: string }[]} */
		removed: []
	};

	const existingRows = await sql`
		SELECT id, slug, source, title, status
		FROM funding
	`;
	const existingSlugs = new Set(existingRows.map((row) => row.slug));
	// Staff can change a listing's address, so its title counts too.
	const existingTitles = new Set(
		existingRows.filter((row) => row.source === CURATED_FUNDING_SOURCE).map((row) => row.title)
	);
	const curatedSlugs = new Set(curatedCaliforniaFunding.map((record) => record.slug));

	for (const record of curatedCaliforniaFunding) {
		// A listing already here belongs to staff: a rerun must not undo an edit or a takedown.
		if (existingSlugs.has(record.slug) || existingTitles.has(record.title)) {
			summary.kept += 1;
			continue;
		}
		const row = toFundingRow(record, publishedAt);
		await sql`
			INSERT INTO funding (
				id, slug, title, description, funder_name, funding_type, funding_types,
				eligibility_type, eligibility_types, focus_areas, tags,
				application_status, open_date, deadline, award_date,
				funding_cycle_notes, is_recurring, recurring_schedule,
				amount_min, amount_max, amount_description,
				funding_term, match_required, match_requirements,
				eligible_costs, region, geographic_restrictions,
				apply_url, contact_email, contact_name, contact_phone,
				image_url, image_urls, status, source,
				featured, unlisted, published_at, admin_notes,
				submitted_by_id, reviewed_by_id
			)
			VALUES (
				${row.id}, ${row.slug}, ${row.title}, ${row.description},
				${row.funder_name}, ${row.funding_type}, ${row.funding_types},
				${row.eligibility_type}, ${row.eligibility_types}, ${row.focus_areas}, ${row.tags},
				${row.application_status}, ${row.open_date}, ${row.deadline}, ${row.award_date},
				${row.funding_cycle_notes}, ${row.is_recurring}, ${row.recurring_schedule},
				${row.amount_min}, ${row.amount_max}, ${row.amount_description},
				${row.funding_term}, ${row.match_required}, ${row.match_requirements},
				${row.eligible_costs}, ${row.region}, ${row.geographic_restrictions},
				${row.apply_url}, ${row.contact_email}, ${row.contact_name}, ${row.contact_phone},
				${row.image_url}, ${row.image_urls}, ${row.status}, ${row.source},
				${row.featured}, ${row.unlisted}, ${row.published_at}, ${row.admin_notes},
				${row.submitted_by_id}, ${row.reviewed_by_id}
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
				DELETE FROM funding
				WHERE id = ${row.id}
			`;
			summary.deleted += 1;
			summary.removed.push({
				slug: row.slug,
				title: row.title,
				source: row.source
			});
		}
	}

	return summary;
}
