import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'a renamed or merged venue shows its new name on events that used the old one',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, venues } = await import('$lib/server/db/schema');
		const { mergeVenues, updateVenue } = await import('$lib/server/venues');
		const { eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [venue, other] = await db
			.insert(venues)
			.values([
				{ name: 'Old ' + marker, slug: 'old-' + marker },
				{ name: 'Other ' + marker, slug: 'other-' + marker }
			])
			.returning();
		const slugs = ['same', 'own-words', 'not-linked'].map((key) => `${key}-${marker}`);
		await db.insert(events).values(
			[
				{ location: venue.name, venueId: venue.id },
				{ location: 'The big hall', venueId: venue.id },
				{ location: venue.name, venueId: null }
			].map((event, index) => ({ ...event, title: slugs[index], slug: slugs[index] }))
		);
		const places = async () => {
			const rows = await db.select().from(events).where(inArray(events.slug, slugs));
			return slugs.map((slug) => rows.find((row) => row.slug === slug)?.location);
		};
		try {
			expect(await updateVenue(venue.id, { name: 'Lost' }, new Date(0))).toBeNull();
			expect((await places())[0]).toBe(venue.name);

			const saved = await updateVenue(venue.id, { name: 'New ' + marker });
			expect(saved?.listingsRenamed).toBe(1);
			expect(await places()).toEqual(['New ' + marker, 'The big hall', venue.name]);

			const pinned = async (data: Parameters<typeof updateVenue>[1]) => {
				await updateVenue(venue.id, { lat: 40.8, lng: -124.1 });
				const row = await updateVenue(venue.id, data);
				expect(row?.pinRemoved).toBe(row?.lat === null);
				return row?.lat ?? null;
			};
			expect(await pinned({ name: 'New ' + marker, address: null })).toBe(40.8);
			expect(await pinned({ address: '1 New Street' })).toBeNull();
			expect(await pinned({ address: ' 1 new  street.', zip: '95501' })).toBe(40.8);
			expect(await pinned({ city: 'Eureka' })).toBeNull();

			const addresses = async () => {
				const rows = await db.select().from(events).where(inArray(events.slug, slugs));
				return slugs.map((slug) => rows.find((row) => row.slug === slug)?.address);
			};
			await updateVenue(venue.id, { address: '1 Old Road' });
			await db
				.update(events)
				.set({ address: '1 Old Road', startDate: new Date('2099-06-10') })
				.where(inArray(events.slug, slugs));
			await db
				.update(events)
				.set({ startDate: new Date('2020-06-10') })
				.where(eq(events.slug, slugs[1]));
			// Only an event still to come at this venue moves with it.
			expect((await updateVenue(venue.id, { address: '2 New Road' }))?.listingsMoved).toBe(1);
			expect(await addresses()).toEqual(['2 New Road', '1 Old Road', '1 Old Road']);
			expect((await updateVenue(venue.id, { address: null }))?.listingsMoved).toBe(0);

			await updateVenue(venue.id, { address: '3 Merged Road' });
			await updateVenue(other.id, { address: '4 Kept Road' });
			await db.update(events).set({ address: '3 Merged Road' }).where(inArray(events.slug, slugs));
			await mergeVenues(other.id, [venue.id]);
			expect(await places()).toEqual([other.name, 'The big hall', venue.name]);
			expect(await addresses()).toEqual(['4 Kept Road', '3 Merged Road', '3 Merged Road']);
		} finally {
			await db.delete(events).where(inArray(events.slug, slugs));
			await db.delete(venues).where(inArray(venues.id, [venue.id, other.id]));
		}
	}
);
