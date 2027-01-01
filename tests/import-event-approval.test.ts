import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'an imported event shows its location once and later source changes still apply',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources, importBatches, importedCandidates, canonicalRecords, events, user } =
			await import('$lib/server/db/schema');
		const { approveCandidate } = await import('$lib/server/import-candidates');
		const id = crypto.randomUUID();
		await db.insert(user).values({ id, name: 'Reviewer', email: id + '@example.test' });
		let eventId: string | undefined;
		try {
			await db.insert(sources).values({
				id,
				name: id,
				slug: id,
				coils: ['events'],
				sourceUrl: 'https://example.test/' + id
			});
			await db.insert(importBatches).values({ id, sourceId: id });
			const place = 'Community Hall, 1 Main St, Sacramento, CA 95814';
			const normalized = {
				coil: 'events',
				title: 'Gathering ' + id,
				description: 'Arts & culture day',
				url: 'https://example.test/e/' + id,
				start_date: '2099-06-10T00:00:00.000Z',
				end_date: '2099-06-10T00:00:00.000Z',
				is_all_day: true,
				timezone: 'America/Los_Angeles',
				location_name: 'Community Hall',
				location_address: '1 Main St, Sacramento, CA 95814',
				location_city: 'Sacramento',
				location_state: 'CA',
				region: 'CA',
				is_virtual: false,
				virtual_url: null,
				tags: []
			};
			const base = {
				sourceId: id,
				batchId: id,
				coil: 'events' as const,
				rawData: {},
				sourceItemId: 'item-1'
			};
			const [first] = await db
				.insert(importedCandidates)
				.values({ ...base, contentFingerprint: 'fp1-' + id, normalizedData: normalized })
				.returning();
			const approved = await approveCandidate(first.id, id);
			const canonicalId = approved!.matchedCanonicalId!;
			const [canonical] = await db
				.select()
				.from(canonicalRecords)
				.where(eq(canonicalRecords.id, canonicalId));
			eventId = canonical.publishedRecordId;
			const [published] = await db.select().from(events).where(eq(events.id, eventId));
			expect(published.location).toBe(place);
			expect(published.isAllDay).toBe(true);

			const moved = 'Tribal Center, 9 River Rd, Davis, CA 95616';
			const [second] = await db
				.insert(importedCandidates)
				.values({
					...base,
					contentFingerprint: 'fp2-' + id,
					dedupeResult: 'update',
					matchedCanonicalId: canonicalId,
					normalizedData: {
						...normalized,
						description: 'Arts & culture day, now in Davis',
						location_name: moved,
						location_address: moved,
						location_city: 'Davis'
					}
				})
				.returning();
			await approveCandidate(second.id, id);
			const [updated] = await db.select().from(events).where(eq(events.id, eventId));
			expect(updated.location).toBe(moved);
			expect(updated.description).toContain('now in Davis');
		} finally {
			if (eventId) {
				await db.delete(canonicalRecords).where(eq(canonicalRecords.publishedRecordId, eventId));
				await db.delete(events).where(eq(events.id, eventId));
			}
			await db.delete(sources).where(eq(sources.id, id));
			await db.delete(user).where(eq(user.id, id));
		}
	}
);
