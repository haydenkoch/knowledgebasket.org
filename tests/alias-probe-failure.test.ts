import { expect, it, vi } from 'vitest';

let failNextExecute = false;
vi.mock('$lib/server/db', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/server/db')>();
	return {
		...real,
		db: new Proxy(real.db, {
			get(target, property) {
				if (property === 'execute' && failNextExecute) {
					failNextExecute = false;
					return () => Promise.reject(new Error('connection timed out'));
				}
				return Reflect.get(target, property);
			}
		})
	};
});

// The first request in a Worker isolate can hit a database blip. The alias
// column check used to remember that failure as "no alias column" for good.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'organizations and venues keep saving aliases after one failed schema check',
	async () => {
		const { db } = await import('$lib/server/db');
		const { organizations, venues } = await import('$lib/server/db/schema');
		const { createOrganization, getOrganizations, updateOrganization } =
			await import('$lib/server/organizations');
		const { createVenue, getVenues, updateVenue } = await import('$lib/server/venues');
		const { eq } = await import('drizzle-orm');
		const marker = crypto.randomUUID();

		failNextExecute = true;
		await getOrganizations({ search: marker }).catch(() => {});
		const org = await createOrganization({ name: 'Org ' + marker });
		failNextExecute = true;
		await getVenues({ search: marker }).catch(() => {});
		const venue = await createVenue({ name: 'Venue ' + marker });
		try {
			await updateOrganization(org.id, { aliases: ['Alias ' + marker] });
			await updateVenue(venue.id, { aliases: ['Alias ' + marker] });
			const [orgRow] = await db
				.select({ aliases: organizations.aliases })
				.from(organizations)
				.where(eq(organizations.id, org.id));
			const [venueRow] = await db
				.select({ aliases: venues.aliases })
				.from(venues)
				.where(eq(venues.id, venue.id));
			expect(orgRow.aliases).toEqual(['Alias ' + marker]);
			expect(venueRow.aliases).toEqual(['Alias ' + marker]);
		} finally {
			await db.delete(venues).where(eq(venues.id, venue.id));
			await db.delete(organizations).where(eq(organizations.id, org.id));
		}
	}
);
