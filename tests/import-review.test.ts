import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'bulk decisions only touch unmatched imports that nobody decided or put on hold',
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
					{ ...base, status: 'needs_info', reviewNotes: 'Waiting for the date' }
				])
				.returning();
			const ids = rows.map((row) => row.id);
			expect(await bulkRejectCandidates(ids, id)).toBe(1);
			expect(await approveNewCandidate(ids[4], id)).toBeNull();
			expect(await approveNewCandidate(ids[1], id)).toBeNull();
			const { items } = await getImportCandidatesForReview({ sourceId: id, status: 'all' });
			expect(items.map((row) => row.status).sort()).toEqual([
				'approved',
				'needs_info',
				'pending_review',
				'rejected',
				'rejected'
			]);
			expect(items.find((row) => row.id === ids[4])?.reviewNotes).toBe('Waiting for the date');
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

it.runIf(Boolean(process.env.DATABASE_URL))(
	'merging a second source into a listing keeps links and images the first source already added',
	async () => {
		const { db } = await import('$lib/server/db');
		const {
			sources,
			importBatches,
			importedCandidates,
			canonicalRecords,
			recordLinks,
			recordImages
		} = await import('$lib/server/db/schema');
		const { syncPublishedEvidence } = await import('$lib/server/import-candidates');
		const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
		const publishedId = crypto.randomUUID();
		try {
			for (const id of [a, b]) {
				await db.insert(sources).values({
					id,
					name: id,
					slug: id,
					coils: ['events'],
					sourceUrl: 'https://example.test/' + id
				});
				await db.insert(importBatches).values({ id, sourceId: id });
			}
			const [canonical] = await db
				.insert(canonicalRecords)
				.values({ coil: 'events', publishedRecordId: publishedId, canonicalTitle: 'Shared' })
				.returning();
			const evidence = {
				urlRoles: { detail_page: [{ url: 'https://example.test/shared' }] },
				imageCandidates: [{ url: 'https://example.test/shared.jpg', role: 'unknown' }]
			};
			const candidates = await db
				.insert(importedCandidates)
				.values(
					[a, b].map((id) => ({
						sourceId: id,
						batchId: id,
						coil: 'events' as const,
						normalizedData: {},
						rawData: {},
						...evidence
					}))
				)
				.returning();
			for (const candidate of candidates) {
				await syncPublishedEvidence(db, candidate, canonical.id, publishedId);
			}
			const links = await db
				.select()
				.from(recordLinks)
				.where(eq(recordLinks.publishedRecordId, publishedId));
			expect(links.map((row) => row.sourceId)).toEqual([a]);
			const images = await db
				.select()
				.from(recordImages)
				.where(eq(recordImages.publishedRecordId, publishedId));
			expect(images.map((row) => row.sourceId)).toEqual([a]);
		} finally {
			await db.delete(canonicalRecords).where(eq(canonicalRecords.publishedRecordId, publishedId));
			for (const id of [a, b]) await db.delete(sources).where(eq(sources.id, id));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'publishing an update with no matched listing is refused, not published as a second copy',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources, importBatches, importedCandidates, events, user } =
			await import('$lib/server/db/schema');
		const { approveCandidate } = await import('$lib/server/import-candidates');
		const id = crypto.randomUUID();
		await db.insert(user).values({ id, name: 'Reviewer', email: id + '@example.test' });
		try {
			await db
				.insert(sources)
				.values({ id, name: id, slug: id, coils: ['events'], sourceUrl: 'https://example.test' });
			await db.insert(importBatches).values({ id, sourceId: id });
			const [candidate] = await db
				.insert(importedCandidates)
				.values({
					sourceId: id,
					batchId: id,
					coil: 'events',
					dedupeResult: 'ambiguous',
					normalizedData: { title: 'Unmatched update ' + id, startDate: '2027-03-01' },
					rawData: {}
				})
				.returning();

			await expect(
				approveCandidate(candidate.id, id, { allowAmbiguous: true, asUpdate: true })
			).rejects.toThrow('Choose the existing listing');

			const [after] = await db
				.select({ status: importedCandidates.status })
				.from(importedCandidates)
				.where(eq(importedCandidates.id, candidate.id));
			expect(after.status).toBe('pending_review');
			expect(
				await db
					.select()
					.from(events)
					.where(eq(events.title, 'Unmatched update ' + id))
			).toEqual([]);
		} finally {
			await db.delete(events).where(eq(events.title, 'Unmatched update ' + id));
			await db.delete(sources).where(eq(sources.id, id));
			await db.delete(user).where(eq(user.id, id));
		}
	}
);
