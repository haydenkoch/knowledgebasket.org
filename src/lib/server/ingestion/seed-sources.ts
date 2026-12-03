import { sql } from 'drizzle-orm';
import { sources } from '../db/schema/sources';

type SourceInsert = typeof sources.$inferInsert;

/** One entry in a seed file. Both camelCase and snake_case keys are accepted. */
export type SeedSource = {
	name: string;
	slug?: string;
	description?: string;
	sourceUrl?: string;
	source_url?: string;
	homepageUrl?: string;
	homepage_url?: string;
	coils?: Array<'events' | 'funding' | 'jobs' | 'red_pages' | 'toolbox'>;
	ingestionMethod?: SourceInsert['ingestionMethod'];
	ingestion_method?: SourceInsert['ingestionMethod'];
	sourceCategory?: SourceInsert['sourceCategory'];
	source_category?: SourceInsert['sourceCategory'];
	adapterType?: string;
	adapter_type?: string;
	adapterConfig?: Record<string, unknown>;
	adapter_config?: Record<string, unknown>;
	fetchCadence?: SourceInsert['fetchCadence'];
	fetch_cadence?: SourceInsert['fetchCadence'];
	fetchUrl?: string;
	fetch_url?: string;
	status?: SourceInsert['status'];
	healthStatus?: SourceInsert['healthStatus'];
	health_status?: SourceInsert['healthStatus'];
	enabled?: boolean;
	stewardNotes?: string;
	steward_notes?: string;
	attributionRequired?: boolean;
	attribution_required?: boolean;
	attributionText?: string;
	attribution_text?: string;
	reviewRequired?: boolean;
	review_required?: boolean;
	autoApprove?: boolean;
	auto_approve?: boolean;
	confidenceScore?: number;
	confidence_score?: number;
	riskProfile?: Record<string, unknown>;
	risk_profile?: Record<string, unknown>;
	dedupeStrategies?: SourceInsert['dedupeStrategies'];
	dedupe_strategies?: SourceInsert['dedupeStrategies'];
	dedupeConfig?: Record<string, unknown>;
	dedupe_config?: Record<string, unknown>;
};

export const DEFAULT_RISK_PROFILE = {
	freshness: 'medium',
	duplication: 'medium',
	legal: 'low',
	normalization: 'medium',
	maintenance: 'medium',
	moderation: 'medium'
};

export function slugifySource(text: string): string {
	return (
		text
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '') || 'source'
	);
}

/**
 * Turns seed entries into source rows. Entries without a source URL are
 * dropped; repeated slugs get a numeric suffix.
 */
export function seedSourceRows(seedData: SeedSource[]): SourceInsert[] {
	const seenSlugs = new Set<string>();
	const rows: SourceInsert[] = [];
	for (const item of seedData) {
		const baseSlug = slugifySource(item.slug ?? item.name);
		let slug = baseSlug;
		let n = 0;
		while (seenSlugs.has(slug)) slug = `${baseSlug.slice(0, 90)}-${++n}`;
		seenSlugs.add(slug);

		const sourceUrl = item.sourceUrl ?? item.source_url ?? '';
		if (!sourceUrl.trim()) continue;

		rows.push({
			name: item.name,
			slug,
			description: item.description ?? null,
			sourceUrl,
			homepageUrl: item.homepageUrl ?? item.homepage_url ?? null,
			coils: item.coils ?? [],
			ingestionMethod: item.ingestionMethod ?? item.ingestion_method ?? 'manual_only',
			sourceCategory: item.sourceCategory ?? item.source_category ?? null,
			adapterType: item.adapterType ?? item.adapter_type ?? null,
			adapterConfig: item.adapterConfig ?? item.adapter_config ?? {},
			fetchCadence: item.fetchCadence ?? item.fetch_cadence ?? 'manual',
			fetchUrl: item.fetchUrl ?? item.fetch_url ?? null,
			status: item.status ?? 'discovered',
			healthStatus: item.healthStatus ?? item.health_status ?? 'unknown',
			enabled: item.enabled ?? false,
			stewardNotes: item.stewardNotes ?? item.steward_notes ?? null,
			attributionRequired: item.attributionRequired ?? item.attribution_required ?? true,
			attributionText: item.attributionText ?? item.attribution_text ?? null,
			reviewRequired: item.reviewRequired ?? item.review_required ?? true,
			autoApprove: item.autoApprove ?? item.auto_approve ?? false,
			confidenceScore: item.confidenceScore ?? item.confidence_score ?? null,
			riskProfile: item.riskProfile ?? item.risk_profile ?? DEFAULT_RISK_PROFILE,
			dedupeStrategies: item.dedupeStrategies ?? item.dedupe_strategies ?? ['url_match'],
			dedupeConfig: item.dedupeConfig ?? item.dedupe_config ?? {}
		});
	}
	return rows;
}

/**
 * Columns a re-seed refreshes from the seed file: what the source is and how
 * to read it. Whether it is switched on, how far it is trusted, its cadence,
 * health and steward notes belong to operators, so re-seeding leaves them.
 */
export const seedRefreshColumns = {
	name: sql`excluded.name`,
	description: sql`excluded.description`,
	sourceUrl: sql`excluded.source_url`,
	homepageUrl: sql`excluded.homepage_url`,
	coils: sql`excluded.coils`,
	ingestionMethod: sql`excluded.ingestion_method`,
	sourceCategory: sql`excluded.source_category`,
	adapterType: sql`excluded.adapter_type`,
	adapterConfig: sql`excluded.adapter_config`,
	fetchUrl: sql`excluded.fetch_url`,
	attributionRequired: sql`excluded.attribution_required`,
	attributionText: sql`excluded.attribution_text`,
	riskProfile: sql`excluded.risk_profile`,
	dedupeStrategies: sql`excluded.dedupe_strategies`,
	dedupeConfig: sql`excluded.dedupe_config`,
	updatedAt: sql`now()`
};

type Inserter = { insert: (typeof import('../db'))['db']['insert'] };

/** Inserts new sources and refreshes the seed-owned columns of existing ones, by slug. */
export async function upsertSeedSources(database: Inserter, seedData: SeedSource[]) {
	const rows = seedSourceRows(seedData);
	if (rows.length === 0) return 0;
	await database
		.insert(sources)
		.values(rows)
		.onConflictDoUpdate({ target: sources.slug, set: seedRefreshColumns });
	return rows.length;
}
