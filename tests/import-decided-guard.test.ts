import { eq, inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

// The review list hides its buttons once an import is decided, but the detail
// page and a second reviewer's stale tab can still post a decision.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'a decided import cannot be approved, sent back, re-matched or archived again',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources, importBatches, importedCandidates, events, organizations, user } =
			await import('$lib/server/db/schema');
		const {
			approveCandidate,
			archiveCandidate,
			createOrganizationFromCandidate,
			markCandidateNeedsInfo,
			resolveCandidateMatch,
			updateCandidateEntityLinks
		} = await import('$lib/server/import-candidates');
		const id = crypto.randomUUID();
		const title = 'Decided ' + id;
		await db.insert(user).values({ id, name: 'Reviewer', email: id + '@example.test' });
		try {
			await db.insert(sources).values({
				id,
				name: id,
				slug: id,
				coils: ['events'],
				sourceUrl: 'https://example.test/' + id
			});
			await db.insert(importBatches).values({ id, sourceId: id });
			const base = {
				sourceId: id,
				batchId: id,
				coil: 'events' as const,
				rawData: {},
				normalizedData: {
					title,
					organization_name: title,
					start_date: '2099-06-10T18:00:00.000Z'
				}
			};
			const [rejected, approved] = await db
				.insert(importedCandidates)
				.values([
					{ ...base, status: 'rejected' },
					{ ...base, status: 'approved' }
				])
				.returning();

			expect(await approveCandidate(rejected.id, id)).toBeNull();
			expect(await db.select().from(events).where(eq(events.title, title))).toHaveLength(0);
			expect(await markCandidateNeedsInfo(approved.id, id)).toBeNull();
			expect(await archiveCandidate(approved.id, id)).toBeNull();
			expect(await resolveCandidateMatch(approved.id, { dedupeResult: 'new' })).toBeNull();
			expect(
				await updateCandidateEntityLinks(approved.id, { organizationName: 'Other' })
			).toBeNull();
			// No organization is published for an import that can't be linked to it.
			expect(await createOrganizationFromCandidate(approved.id)).toBeNull();
			expect(
				await db.select().from(organizations).where(eq(organizations.name, title))
			).toHaveLength(0);

			const rows = await db
				.select({ id: importedCandidates.id, status: importedCandidates.status })
				.from(importedCandidates)
				.where(inArray(importedCandidates.id, [rejected.id, approved.id]));
			expect(rows.find((row) => row.id === rejected.id)?.status).toBe('rejected');
			expect(rows.find((row) => row.id === approved.id)?.status).toBe('approved');
		} finally {
			const { canonicalRecords } = await import('$lib/server/db/schema');
			const leaked = await db.select({ id: events.id }).from(events).where(eq(events.title, title));
			if (leaked.length) {
				const ids = leaked.map((row) => row.id);
				await db.delete(canonicalRecords).where(inArray(canonicalRecords.publishedRecordId, ids));
				await db.delete(events).where(inArray(events.id, ids));
			}
			await db.delete(sources).where(eq(sources.id, id));
			await db.delete(user).where(eq(user.id, id));
		}
	}
);
