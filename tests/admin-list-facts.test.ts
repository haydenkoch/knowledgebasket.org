import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { eventLists, events, jobs, organizations, venues } from '$lib/server/db/schema';
import { addEventToList, getAllListsWithCounts, getListEvents } from '$lib/server/event-lists';
import { countOrganizationListings } from '$lib/server/organizations';
import { countVenueEvents } from '$lib/server/venues';
import { runUnifiedSearch } from '$lib/server/search-service';
import type { SearchSurface } from '$lib/server/search-contracts';

describe.runIf(Boolean(process.env.DATABASE_URL))('facts staff see in admin lists', () => {
	const key = crypto.randomUUID();
	const day = 24 * 60 * 60 * 1000;
	const ids: Record<string, string> = {};
	let list = '';
	let org = '';
	let emptyOrg = '';
	let venue = '';

	beforeAll(async () => {
		const orgs = await db
			.insert(organizations)
			.values([
				{ name: `Org ${key}`, slug: `org-${key}` },
				{ name: `Empty ${key}`, slug: `empty-${key}` }
			])
			.returning({ id: organizations.id });
		[org, emptyOrg] = orgs.map(({ id }) => id);
		[{ id: venue }] = await db
			.insert(venues)
			.values({ name: `Venue ${key}`, slug: key })
			.returning({ id: venues.id });
		const rows = [
			{ name: 'current', status: 'published', days: 30 },
			{ name: 'over', status: 'published', days: -30 },
			{ name: 'unlisted', status: 'published', days: 30, unlisted: true },
			{ name: 'pending', status: 'pending', days: 30 }
		];
		const saved = await db
			.insert(events)
			.values(
				rows.map(({ name, status, days, unlisted }) => ({
					title: `${key} ${name}`,
					slug: `${key}-${name}`,
					status,
					unlisted,
					startDate: new Date(Date.now() + days * day),
					organizationId: org,
					venueId: venue
				}))
			)
			.returning({ id: events.id });
		saved.forEach(({ id }, i) => (ids[rows[i].name] = id));
		await db.insert(jobs).values({ title: key, slug: key, status: 'draft', organizationId: org });
		[{ id: list }] = await db
			.insert(eventLists)
			.values({ title: key, slug: key })
			.returning({ id: eventLists.id });
		for (const { name } of rows) await addEventToList(list, ids[name]);
	});

	afterAll(async () => {
		await db.delete(eventLists).where(eq(eventLists.slug, key));
		await db.delete(jobs).where(eq(jobs.slug, key));
		await db.delete(events).where(inArray(events.id, Object.values(ids)));
		await db.delete(venues).where(eq(venues.id, venue));
		await db.delete(organizations).where(inArray(organizations.id, [org, emptyOrg]));
	});

	it('marks which events in a curated list visitors cannot see', async () => {
		const rows = await getListEvents(list);
		expect(rows.filter(({ over }) => over).map(({ id }) => id)).toEqual([ids.over]);
		const summary = (await getAllListsWithCounts()).find(({ id }) => id === list);
		expect(summary).toMatchObject({ itemCount: 4, visibleCount: 1 });
	});

	it('counts the listings that name each organization and venue', async () => {
		expect(await countOrganizationListings([org, emptyOrg])).toEqual({ [org]: 5 });
		expect(await countVenueEvents([venue])).toEqual({ [venue]: 4 });
		expect(await countOrganizationListings([])).toEqual({});
	});

	it('finds listings in every state for staff only, with their status', async () => {
		const search = async (surface: SearchSurface) =>
			(
				await runUnifiedSearch({
					surface,
					scope: 'all',
					q: key,
					page: 1,
					limit: 10,
					sort: 'relevance',
					filters: {}
				})
			).results.filter(({ kind }) => kind === 'content');
		const found = await search('admin');
		expect(Object.fromEntries(found.map(({ id, status }) => [id, status]))).toMatchObject({
			[ids.current]: 'published',
			[ids.over]: 'published',
			[ids.unlisted]: 'published',
			[ids.pending]: 'pending'
		});
		expect(found.filter(({ scope }) => scope === 'events')[0].id).toBe(ids.current);
		expect(found.find(({ scope }) => scope === 'jobs')?.status).toBe('draft');

		for (const surface of ['global', 'autocomplete', 'browse'] as const) {
			const results = await search(surface);
			expect(results.map(({ id }) => id)).toEqual([ids.current]);
			expect(results[0]).not.toHaveProperty('status');
		}
	});
});
