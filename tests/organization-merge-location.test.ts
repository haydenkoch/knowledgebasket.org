import { inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

// Each empty field was filled from whichever duplicate had it, so the kept
// organization could show one address on another one's map point.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'merging organizations takes a location from one place only',
	async () => {
		const { db } = await import('$lib/server/db');
		const { organizations } = await import('$lib/server/db/schema');
		const { mergeOrganizations } = await import('$lib/server/organizations');
		const marker = crypto.randomUUID();
		const organization = (label: string, extra: Record<string, unknown>) => ({
			name: `${label} ${marker}`,
			slug: `${label}-${marker}`,
			...extra
		});
		const ids = (
			await db
				.insert(organizations)
				.values([
					organization('kept', { address: '1 Main St', city: 'Ukiah', state: 'CA' }),
					organization('other', { address: '99 Far Rd', city: 'Eureka', lat: 40.8, lng: -124.1 }),
					organization('same', { address: '1 main st', zip: '95482', lat: 39.1, lng: -123.2 }),
					organization('empty', {}),
					organization('city', { city: 'Willits', state: 'CA', lat: 39.4, lng: -123.3 }),
					organization('street', { address: '5 Oak Ave', city: 'Covelo', lat: 39.8, lng: -123.2 })
				])
				.returning({ id: organizations.id })
		).map((row) => row.id);
		const [kept, other, same, empty, city, street] = ids;
		try {
			expect(await mergeOrganizations(kept, [other])).toMatchObject({
				address: '1 Main St',
				city: 'Ukiah',
				zip: null,
				lat: null,
				lng: null
			});
			expect(await mergeOrganizations(kept, [same])).toMatchObject({
				address: '1 Main St',
				zip: '95482',
				lat: 39.1,
				lng: -123.2
			});
			expect(await mergeOrganizations(empty, [city, street])).toMatchObject({
				address: '5 Oak Ave',
				city: 'Covelo',
				state: null,
				lat: 39.8,
				lng: -123.2
			});
		} finally {
			await db.delete(organizations).where(inArray(organizations.id, ids));
		}
	}
);
