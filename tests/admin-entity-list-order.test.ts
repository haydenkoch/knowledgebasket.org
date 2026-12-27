import { expect, it } from 'vitest';

// Organizations and venues loaded in one batch share an update time. Without a
// tiebreaker each page sorts those ties its own way, so one row can show on two
// pages while another never shows.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'pages organization and venue lists with tied update times without repeats or gaps',
	async () => {
		const { db } = await import('../src/lib/server/db');
		const { organizations, venues } = await import('../src/lib/server/db/schema');
		const { getOrganizations } = await import('../src/lib/server/organizations');
		const { getVenues } = await import('../src/lib/server/venues');
		const { inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const updatedAt = new Date('2027-01-01T00:00:00.000Z');
		const rows = () =>
			Array.from({ length: 12 }, () => ({
				name: `Order ${marker}`,
				slug: crypto.randomUUID(),
				updatedAt
			}));
		const orgIds = (
			await db.insert(organizations).values(rows()).returning({ id: organizations.id })
		).map((r) => r.id);
		const venueIds = (await db.insert(venues).values(rows()).returning({ id: venues.id })).map(
			(r) => r.id
		);
		try {
			for (const limit of [1, 5]) {
				const orgSeen: string[] = [];
				const venueSeen: string[] = [];
				for (let page = 1; page <= Math.ceil(12 / limit); page++) {
					const orgPage = await getOrganizations({ search: marker, page, limit });
					orgSeen.push(...orgPage.orgs.map((org) => org.id));
					const venuePage = await getVenues({ search: marker, page, limit });
					venueSeen.push(...venuePage.venues.map((venue) => venue.id));
				}
				expect([...orgSeen].sort()).toEqual([...orgIds].sort());
				expect([...venueSeen].sort()).toEqual([...venueIds].sort());
			}
		} finally {
			await db.delete(organizations).where(inArray(organizations.id, orgIds));
			await db.delete(venues).where(inArray(venues.id, venueIds));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))('lists names A to Z whatever their case', async () => {
	const { db } = await import('../src/lib/server/db');
	const { organizations, venues } = await import('../src/lib/server/db/schema');
	const { getOrganizations } = await import('../src/lib/server/organizations');
	const { getVenues } = await import('../src/lib/server/venues');
	const { ilike } = await import('drizzle-orm');
	const marker = crypto.randomUUID();
	const names = [`Zuni ${marker}`, `acorn ${marker}`, `Miwok ${marker}`];
	const rows = () => names.map((name) => ({ name, slug: crypto.randomUUID() }));
	await db.insert(organizations).values(rows());
	await db.insert(venues).values(rows());
	try {
		const wanted = [names[1], names[2], names[0]];
		const { orgs } = await getOrganizations({ search: marker, byName: true });
		expect(orgs.map((org) => org.name)).toEqual(wanted);
		const found = await getVenues({ search: marker, byName: true });
		expect(found.venues.map((venue) => venue.name)).toEqual(wanted);
	} finally {
		await db.delete(organizations).where(ilike(organizations.name, `%${marker}`));
		await db.delete(venues).where(ilike(venues.name, `%${marker}`));
	}
});
