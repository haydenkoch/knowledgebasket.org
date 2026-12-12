import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'bulk decisions only touch unmatched, still-open imports',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources, importBatches, importedCandidates, user } =
			await import('$lib/server/db/schema');
		const { bulkRejectCandidates, approveNewCandidate, getImportCandidatesForReview } =
			await import('$lib/server/import-candidates');
		const id = crypto.randomUUID();
		await db.insert(user).values({ id, name: 'Reviewer', email: id + '@example.test' });
		try {
			await db
				.insert(sources)
				.values({ id, name: id, slug: id, coils: ['events'], sourceUrl: 'https://example.test' });
			await db.insert(importBatches).values({ id, sourceId: id });
			const base = {
				sourceId: id,
				batchId: id,
				coil: 'events' as const,
				normalizedData: {},
				rawData: {}
			};
			const rows = await db
				.insert(importedCandidates)
				.values([
					base,
					{ ...base, status: 'rejected' },
					{ ...base, status: 'approved' },
					{ ...base, dedupeResult: 'update' },
					{ ...base, status: 'needs_info' }
				])
				.returning();
			const ids = rows.map((row) => row.id);
			expect(await bulkRejectCandidates(ids, id)).toBe(2);
			expect(await approveNewCandidate(ids[1], id)).toBeNull();
			const { items } = await getImportCandidatesForReview({ sourceId: id, status: 'all' });
			expect(items.map((row) => row.status).sort()).toEqual([
				'approved',
				'pending_review',
				'rejected',
				'rejected',
				'rejected'
			]);
			expect(await bulkRejectCandidates(ids, id)).toBe(0);
		} finally {
			await db.delete(sources).where(eq(sources.id, id));
			await db.delete(user).where(eq(user.id, id));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'suggests a title beyond the first hundred without discarding a different listing',
	async () => {
		const { db } = await import('$lib/server/db');
		const { canonicalRecords } = await import('$lib/server/db/schema');
		const { createDedupeLookup, runDedupeStrategies } =
			await import('$lib/server/ingestion/dedupe');
		const tag = crypto.randomUUID();
		const title = 'Spring training ' + tag;
		const rows = Array.from({ length: 125 }, (_, i) => ({
			coil: 'toolbox' as const,
			canonicalTitle: i === 124 ? title : 'Other title ' + i,
			publishedRecordId: crypto.randomUUID(),
			compositeKey: tag
		}));
		const inserted = await db
			.insert(canonicalRecords)
			.values(rows)
			.returning({ id: canonicalRecords.id });
		try {
			const lookup = createDedupeLookup();
			const record = {
				coil: 'toolbox' as const,
				title,
				description: null,
				url: null,
				organization_name: null,
				organization_id: null,
				tags: [],
				region: null,
				image_url: null,
				resource_type: 'guide' as const,
				format: 'html' as const,
				topics: [],
				publisher: null,
				publication_date: null,
				last_verified_at: null,
				link_healthy: true,
				file_size: null
			};
			const result = await runDedupeStrategies(['title_fuzzy'], record, tag, lookup);
			expect(result.match?.canonicalRecordId).toBe(inserted[124].id);
			expect(result.result).toBe('ambiguous');
			const confirmed = await runDedupeStrategies(
				['title_fuzzy', 'url_match'],
				{ ...record, url: 'https://example.test/course' },
				tag,
				{
					...lookup,
					byUrl: async () => ({
						strategy: 'url_match',
						canonicalRecordId: inserted[1].id,
						confidence: 1
					})
				}
			);
			expect(confirmed.strategyUsed).toBe('url_match');
			expect(await lookup.byTitleSimilarity('toolbox', '')).toBeNull();
			expect(await lookup.byTitleSimilarity('events', title)).toBeNull();
		} finally {
			await db.delete(canonicalRecords).where(eq(canonicalRecords.compositeKey, tag));
		}
	}
);
