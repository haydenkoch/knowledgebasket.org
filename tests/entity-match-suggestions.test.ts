import { expect, it } from 'vitest';

// Imports pass the city and state along with the name. Searching for all of
// them as one phrase matched no row, so every import created a duplicate
// organization and venue instead of linking the existing one.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'finds an existing organization and venue when the import also knows the city and state',
	async () => {
		const { db } = await import('$lib/server/db');
		const { organizations, venues } = await import('$lib/server/db/schema');
		const { suggestOrganizationMatches } = await import('$lib/server/organizations');
		const { suggestVenueMatches } = await import('$lib/server/venues');
		const { eq } = await import('drizzle-orm');
		const marker = crypto.randomUUID().slice(0, 8);
		const [org] = await db
			.insert(organizations)
			.values({
				slug: 'kbhunt-org-' + marker,
				name: 'Yurok Council ' + marker,
				city: 'Klamath',
				state: 'CA'
			})
			.returning();
		const [venue] = await db
			.insert(venues)
			.values({
				slug: 'kbhunt-venue-' + marker,
				name: 'Community Hall ' + marker,
				city: 'Klamath',
				state: 'CA'
			})
			.returning();
		try {
			const orgMatches = await suggestOrganizationMatches({
				name: 'Yurok Council ' + marker,
				website: 'https://yurok.example',
				city: 'Klamath',
				state: 'CA'
			});
			expect(orgMatches[0]?.organization.id).toBe(org.id);
			expect(orgMatches[0]?.score).toBeGreaterThanOrEqual(8);
			const venueMatches = await suggestVenueMatches({
				name: 'Community Hall ' + marker,
				address: '1 Main St',
				city: 'Klamath',
				state: 'CA'
			});
			expect(venueMatches[0]?.venue.id).toBe(venue.id);
			expect(venueMatches[0]?.score).toBeGreaterThanOrEqual(8);
		} finally {
			await db.delete(venues).where(eq(venues.id, venue.id));
			await db.delete(organizations).where(eq(organizations.id, org.id));
		}
	}
);

// Staff typed "Bear River Casino Resort" while "Bear River Casino" was already there. Only a
// list that a person chooses from may offer it: imports link the best match by themselves.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'finds a shorter name inside a longer one only when asked',
	async () => {
		const { db } = await import('$lib/server/db');
		const { organizations, venues } = await import('$lib/server/db/schema');
		const { suggestOrganizationMatches } = await import('$lib/server/organizations');
		const { suggestVenueMatches } = await import('$lib/server/venues');
		const { eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID().slice(0, 8);
		const name = `Kbhunt ${marker} Food & Wine`;
		const orgs = await db
			.insert(organizations)
			.values([
				{ slug: 'kbhunt-part-' + marker, name },
				// Part of a word is not part of the name.
				{ slug: 'kbhunt-word-' + marker, name: `Kbhunt ${marker} Food & Wine Res` }
			])
			.returning();
		const [venue] = await db
			.insert(venues)
			.values({ slug: 'kbhunt-part-' + marker, name })
			.returning();
		try {
			const longer = `The Kbhunt ${marker} Food and Wine Resort, Inc.`;
			const offered = await suggestOrganizationMatches({ name: longer, shorterNames: true });
			expect(offered.map(({ organization }) => organization.id)).toEqual([orgs[0].id]);
			expect(await suggestOrganizationMatches({ name: longer })).toEqual([]);
			const places = await suggestVenueMatches({ name: longer, shorterNames: true });
			expect(places.map((match) => match.venue.id)).toEqual([venue.id]);
			expect(await suggestVenueMatches({ name: longer })).toEqual([]);
		} finally {
			await db.delete(venues).where(eq(venues.id, venue.id));
			await db.delete(organizations).where(
				inArray(
					organizations.id,
					orgs.map(({ id }) => id)
				)
			);
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'puts the most used of equal matches first, counting listings and venues',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, jobs, organizations, venues } = await import('$lib/server/db/schema');
		const { suggestOrganizationMatches } = await import('$lib/server/organizations');
		const { suggestVenueMatches } = await import('$lib/server/venues');
		const { eq, inArray } = await import('drizzle-orm');
		const key = 'kbhunt-used-' + crypto.randomUUID().slice(0, 8);
		const older = new Date('2020-01-01');
		// Without the counts, the most recently changed one would come first.
		const pair = [
			{ slug: key + '-used', name: key, updatedAt: older },
			{ slug: key + '-unused', name: key }
		];
		const [usedOrg, unusedOrg] = await db.insert(organizations).values(pair).returning();
		const [usedVenue, unusedVenue] = await db
			.insert(venues)
			.values([{ ...pair[0], organizationId: usedOrg.id }, pair[1]])
			.returning();
		await db.insert(events).values({ title: key, slug: key, venueId: usedVenue.id });
		await db.insert(jobs).values({ title: key, slug: key, organizationId: usedOrg.id });
		try {
			const orgMatches = await suggestOrganizationMatches({ name: key });
			expect(orgMatches.map((match) => [match.organization.id, match.usageCount])).toEqual([
				[usedOrg.id, 2],
				[unusedOrg.id, 0]
			]);
			const venueMatches = await suggestVenueMatches({ name: key });
			expect(venueMatches.map((match) => [match.venue.id, match.eventCount])).toEqual([
				[usedVenue.id, 1],
				[unusedVenue.id, 0]
			]);
		} finally {
			await db.delete(jobs).where(eq(jobs.slug, key));
			await db.delete(events).where(eq(events.slug, key));
			await db.delete(venues).where(inArray(venues.id, [usedVenue.id, unusedVenue.id]));
			await db.delete(organizations).where(inArray(organizations.id, [usedOrg.id, unusedOrg.id]));
		}
	}
);
