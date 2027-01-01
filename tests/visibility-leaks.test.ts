import { describe, expect, it } from 'vitest';
import { inArray } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { bookmarks, events, funding, orgFollows, organizations, user } from '$lib/server/db/schema';
import { getPersonalCalendarFeedEvents } from '$lib/server/personalization';
import { runUnifiedSearch } from '$lib/server/search-service';
import type { SearchRequest } from '$lib/server/search-contracts';

const search = (overrides: Partial<SearchRequest>) =>
	runUnifiedSearch({
		surface: 'global',
		scope: 'all',
		q: '',
		page: 1,
		limit: 10,
		sort: 'title',
		filters: {},
		...overrides
	});

describe.runIf(Boolean(process.env.DATABASE_URL))('public visibility', () => {
	it('keeps unlisted and unpublished events of followed organizations out of the personal calendar feed', async () => {
		const key = crypto.randomUUID();
		const [org] = await db
			.insert(organizations)
			.values({ slug: key, name: key })
			.returning({ id: organizations.id });
		await db.insert(user).values({ id: key, name: key, email: key + '@example.test' });
		await db.insert(orgFollows).values({ userId: key, organizationId: org.id });
		const rows = await db
			.insert(events)
			.values(
				['listed', 'unlisted', 'draft'].map((name) => ({
					slug: key + name,
					title: key + ' ' + name,
					organizationId: org.id,
					startDate: new Date('2031-01-01T18:00:00Z'),
					status: name === 'draft' ? 'draft' : 'published',
					unlisted: name === 'unlisted'
				}))
			)
			.returning({ id: events.id });
		try {
			const feed = await getPersonalCalendarFeedEvents(key);
			expect(feed.map((event) => event.slug)).toEqual([key + 'listed']);

			// Saving is a choice made on the event's own page, so a saved unlisted event stays; a draft does not.
			await db
				.insert(bookmarks)
				.values(rows.map(({ id }) => ({ userId: key, itemType: 'event' as const, itemId: id })));
			const saved = await getPersonalCalendarFeedEvents(key);
			expect(saved.map((event) => event.slug).sort()).toEqual([key + 'listed', key + 'unlisted']);
		} finally {
			await db.delete(events).where(
				inArray(
					events.id,
					rows.map((row) => row.id)
				)
			);
			await db.delete(user).where(inArray(user.id, [key]));
			await db.delete(organizations).where(inArray(organizations.id, [org.id]));
		}
	});

	it('gives the Content Areas facet the scope key the search page hides, not a filter key', async () => {
		const response = await search({});
		const contentAreas = response.facets.find((facet) => facet.label === 'Content Areas');
		expect(contentAreas?.key).toBe('scope');
	});

	it('applies the autocomplete field allowlist to single-scope API searches', async () => {
		const key = crypto.randomUUID();
		const [row] = await db
			.insert(funding)
			.values({
				slug: key,
				title: key,
				status: 'published',
				contactEmail: key + '@example.test'
			})
			.returning({ id: funding.id });
		try {
			const grouped = await search({ surface: 'autocomplete', q: key });
			const single = await search({ surface: 'autocomplete', scope: 'funding', q: key });
			expect(grouped.results.map((result) => result.slug)).toEqual([key]);
			expect(single.results.map((result) => result.slug)).toEqual([key]);
			expect(JSON.stringify(single)).not.toContain(key + '@example.test');
			expect(single.results[0].fields).toBeUndefined();

			// The search page never shows the full record; the section pages do.
			const page = await search({ surface: 'global', scope: 'funding', q: key });
			const section = await search({ surface: 'browse', scope: 'funding', q: key });
			expect(page.results[0].fields).toBeUndefined();
			expect(section.results[0].fields).toMatchObject({ slug: key });
		} finally {
			await db.delete(funding).where(inArray(funding.id, [row.id]));
		}
	});

	it('hides past events from search unless the request asks for past dates, like the events page', async () => {
		const key = crypto.randomUUID();
		const rows = await db
			.insert(events)
			.values(
				[
					['past', new Date('2001-01-01T18:00:00Z')],
					['upcoming', new Date('2031-01-01T18:00:00Z')]
				].map(([name, startDate]) => ({
					slug: key + name,
					title: key + ' ' + name,
					startDate: startDate as Date,
					status: 'published'
				}))
			)
			.returning({ id: events.id });
		try {
			const slugs = async (overrides: Partial<SearchRequest>) =>
				(await search({ q: key, ...overrides })).results.map((result) => result.slug);
			expect(await slugs({})).toEqual([key + 'upcoming']);
			expect(await slugs({ scope: 'events' })).toEqual([key + 'upcoming']);
			expect(await slugs({ scope: 'events', dateFrom: '2000-01-01' })).toEqual([
				key + 'past',
				key + 'upcoming'
			]);
		} finally {
			await db.delete(events).where(
				inArray(
					events.id,
					rows.map((row) => row.id)
				)
			);
		}
	});
});
