import { eq, inArray, like } from 'drizzle-orm';
import { expect, it } from 'vitest';

// A pending import remembers the venue and organization it was matched to.
// Merging that venue or organization away deleted the row but left the import
// pointing at it, so approving the import failed until someone re-picked them.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'a pending import matched to a merged venue or organization can still be approved',
	async () => {
		const { db } = await import('$lib/server/db');
		const schema = await import('$lib/server/db/schema');
		const { sources, importBatches, importedCandidates, events, organizations, venues, user } =
			schema;
		const { approveCandidate } = await import('$lib/server/import-candidates');
		const { deleteVenue, mergeVenues } = await import('$lib/server/venues');
		const { deleteOrganization, mergeOrganizations } = await import('$lib/server/organizations');
		const id = crypto.randomUUID();
		const title = 'Merged match ' + id;
		await db.insert(user).values({ id, name: 'Reviewer', email: id + '@example.test' });
		const named = (label: string) => ({ name: `${label} ${id}`, slug: `${label}-${id}` });
		const [keptVenue, oldVenue] = await db
			.insert(venues)
			.values([named('kept-venue'), named('old-venue')])
			.returning({ id: venues.id });
		const [keptOrg, oldOrg] = await db
			.insert(organizations)
			.values([named('kept-org'), named('old-org')])
			.returning({ id: organizations.id });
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
						title,
						start_date: '2099-06-10T18:00:00.000Z',
						venue_id: oldVenue.id,
						organization_id: oldOrg.id
					}
				})
				.returning();

			await mergeVenues(keptVenue.id, [oldVenue.id]);
			await mergeOrganizations(keptOrg.id, [oldOrg.id]);
			await approveCandidate(candidate.id, id);

			const [published] = await db.select().from(events).where(eq(events.title, title));
			expect(published?.venueId).toBe(keptVenue.id);
			expect(published?.organizationId).toBe(keptOrg.id);

			// Deleting one clears the link; a link left behind earlier no longer stops the approval.
			const [linked, leftBehind] = await db
				.insert(importedCandidates)
				.values(
					[
						[keptVenue.id, keptOrg.id],
						[oldVenue.id, oldOrg.id]
					].map(([venue_id, organization_id], index) => ({
						sourceId: id,
						batchId: id,
						coil: 'events' as const,
						rawData: {},
						normalizedData: {
							title: `${title} ${index}`,
							start_date: '2099-06-11T18:00:00.000Z',
							venue_id,
							organization_id
						}
					}))
				)
				.returning();
			await deleteVenue(keptVenue.id);
			await deleteOrganization(keptOrg.id);
			const [cleared] = await db
				.select()
				.from(importedCandidates)
				.where(eq(importedCandidates.id, linked.id));
			expect(cleared.normalizedData).toEqual({
				title: `${title} 0`,
				start_date: '2099-06-11T18:00:00.000Z'
			});
			await approveCandidate(leftBehind.id, id);
			const [plain] = await db
				.select()
				.from(events)
				.where(eq(events.title, `${title} 1`));
			expect(plain).toMatchObject({ venueId: null, organizationId: null, status: 'published' });
		} finally {
			const leaked = await db
				.select({ id: events.id })
				.from(events)
				.where(like(events.title, title + '%'));
			if (leaked.length) {
				const ids = leaked.map((row) => row.id);
				await db
					.delete(schema.canonicalRecords)
					.where(inArray(schema.canonicalRecords.publishedRecordId, ids));
				await db.delete(events).where(inArray(events.id, ids));
			}
			await db.delete(sources).where(eq(sources.id, id));
			await db.delete(venues).where(inArray(venues.id, [keptVenue.id, oldVenue.id]));
			await db.delete(organizations).where(inArray(organizations.id, [keptOrg.id, oldOrg.id]));
			await db.delete(user).where(eq(user.id, id));
		}
	}
);
