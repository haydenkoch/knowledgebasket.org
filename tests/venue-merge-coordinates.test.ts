import { inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

// Each empty field of the kept venue was filled from whichever duplicate had
// it. A kept venue with its own address and no map point took the point of a
// duplicate at a different address, and an empty one could get a street from
// one duplicate and a city from another.
it.runIf(Boolean(process.env.DATABASE_URL))(
	"merging venues never pairs one address with another address's map point",
	async () => {
		const { db } = await import('$lib/server/db');
		const { venues } = await import('$lib/server/db/schema');
		const { mergeVenues } = await import('$lib/server/venues');
		const marker = crypto.randomUUID();
		const venue = (label: string, extra: Record<string, unknown>) => ({
			name: `${label} ${marker}`,
			slug: `${label}-${marker}`,
			...extra
		});
		const rows = await db
			.insert(venues)
			.values([
				venue('kept', { address: '1 Main St', city: 'Ukiah', state: 'CA' }),
				venue('other', {
					address: '99 Far Rd',
					city: 'Eureka',
					state: 'CA',
					lat: 40.8,
					lng: -124.1
				}),
				venue('empty', {}),
				venue('street', { address: '5 Oak Ave', lat: 39.5, lng: -123.25 }),
				venue('city', { city: 'Willits', state: 'CA' })
			])
			.returning({ id: venues.id });
		const [kept, other, empty, street, city] = rows.map((row) => row.id);
		try {
			const merged = await mergeVenues(kept, [other]);
			expect(merged).toMatchObject({ address: '1 Main St', city: 'Ukiah', lat: null, lng: null });

			const filled = await mergeVenues(empty, [city, street]);
			// One duplicate supplies the whole location: the first one with a street address.
			expect(filled).toMatchObject({ address: '5 Oak Ave', city: null, lat: 39.5, lng: -123.25 });
		} finally {
			await db.delete(venues).where(inArray(venues.id, [kept, other, empty, street, city]));
		}
	}
);
