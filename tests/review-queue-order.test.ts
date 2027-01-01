import { eq, inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

// Imports saved in one transaction share an import time, and sources loaded
// together share an update time. Without a tiebreaker each page sorts the ties
// its own way: one row shows twice and another is never offered for review.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'pages the review queue and the sources list with tied times without repeats or gaps',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources, importBatches, importedCandidates } = await import('$lib/server/db/schema');
		const { getImportCandidatesForReview } = await import('$lib/server/import-candidates');
		const { getSourcesForAdmin } = await import('$lib/server/sources');
		const marker = crypto.randomUUID();
		const at = new Date('2027-01-01T00:00:00.000Z');
		const sourceIds = Array.from({ length: 12 }, () => crypto.randomUUID());
		const [sourceId] = sourceIds;
		await db.insert(sources).values(
			sourceIds.map((id) => ({
				id,
				name: `Order ${marker}`,
				slug: id,
				reviewRequired: id === sourceId,
				quarantined: id === sourceIds[1],
				coils: ['events'] as ['events'],
				sourceUrl: 'https://example.test/' + id,
				updatedAt: at
			}))
		);
		try {
			await db.insert(importBatches).values({ id: sourceId, sourceId });
			const candidateIds = (
				await db
					.insert(importedCandidates)
					.values(
						Array.from({ length: 12 }, (_, index) => ({
							sourceId,
							batchId: sourceId,
							coil: 'events' as const,
							rawData: {},
							normalizedData: { title: `Item no${index}` },
							importedAt: at
						}))
					)
					.returning({ id: importedCandidates.id })
			).map((row) => row.id);

			const flagged = await getSourcesForAdmin({ search: marker, reviewRequired: true });
			expect(flagged.items.map((item) => item.id)).toEqual([sourceId]);
			const held = await getSourcesForAdmin({ search: marker, quarantined: true });
			expect(held.items.map((item) => item.id)).toEqual([sourceIds[1]]);
			// Staff search for the title they can see, not only for where it came from.
			await db
				.update(importedCandidates)
				.set({ normalizedData: { name: `Basket ${marker} 100%` } })
				.where(eq(importedCandidates.id, candidateIds[0]));
			const found = async (search: string) =>
				(await getImportCandidatesForReview({ sourceId, search })).items.map((item) => item.id);
			expect(await found(`basket ${marker} 100%`)).toEqual([candidateIds[0]]);
			expect(await found('item no11')).toEqual([candidateIds[11]]);
			expect(await found('item %1')).toEqual([]);
			for (const limit of [1, 5]) {
				const queue: string[] = [];
				const list: string[] = [];
				for (let page = 1; page <= Math.ceil(12 / limit); page++) {
					const review = await getImportCandidatesForReview({ sourceId, page, limit });
					queue.push(...review.items.map((item) => item.id));
					const admin = await getSourcesForAdmin({ search: marker, page, limit });
					list.push(...admin.items.map((source) => source.id));
				}
				expect([...queue].sort()).toEqual([...candidateIds].sort());
				expect([...list].sort()).toEqual([...sourceIds].sort());
			}
		} finally {
			await db.delete(importedCandidates).where(eq(importedCandidates.sourceId, sourceId));
			await db.delete(importBatches).where(eq(importBatches.sourceId, sourceId));
			await db.delete(sources).where(inArray(sources.id, sourceIds));
		}
	}
);
