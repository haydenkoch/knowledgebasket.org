import { eq, inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

// Linking renames the import's organization, so the other matches for the name the source
// gave were gone and a wrong choice could not be changed.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'an import linked to one organization or venue still offers the others',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources, importBatches, importedCandidates, organizations, venues } =
			await import('$lib/server/db/schema');
		const { getCandidateReviewDetail, updateCandidateEntityLinks } =
			await import('$lib/server/import-candidates');
		const id = crypto.randomUUID();
		const word = 'Zyx' + id.slice(0, 8);
		const named = (name: string, i: number) => ({ name, slug: `${i}-${id}` });
		const orgs = await db
			.insert(organizations)
			.values([`${word} Council`, `${word} Council Foundation`].map(named))
			.returning();
		const places = await db
			.insert(venues)
			.values([`${word} Hall`, `${word} Hall Annex`].map(named))
			.returning();
		try {
			await db.insert(sources).values({
				id,
				name: id,
				slug: id,
				coils: ['events'],
				sourceUrl: 'https://example.test/' + id
			});
			await db.insert(importBatches).values({ id, sourceId: id });
			const [candidate] = await db
				.insert(importedCandidates)
				.values({
					sourceId: id,
					batchId: id,
					coil: 'events',
					rawData: {},
					normalizedData: {
						title: id,
						organization_name: `${word} Council`,
						location_name: `${word} Hall`
					}
				})
				.returning();
			const offered = async () => {
				const detail = (await getCandidateReviewDetail(candidate.id))!;
				return [
					detail.suggestedOrganizations.map(({ organization }) => organization.id).sort(),
					detail.suggestedVenues.map(({ venue }) => venue.id).sort()
				];
			};
			const first = await offered();
			expect(first[0]).toContain(orgs[0].id);
			for (const i of [1, 0, 1]) {
				await updateCandidateEntityLinks(candidate.id, {
					organizationId: orgs[i].id,
					organizationName: orgs[i].name,
					venueId: places[i].id,
					venueName: places[i].name
				});
				expect(await offered()).toEqual(first);
			}
		} finally {
			await db.delete(sources).where(eq(sources.id, id));
			const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
			await db.delete(venues).where(inArray(venues.id, ids(places)));
			await db.delete(organizations).where(inArray(organizations.id, ids(orgs)));
		}
	}
);
