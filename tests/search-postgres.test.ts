import { describe, it, expect } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { events, funding, jobs, toolboxResources } from '$lib/server/db/schema';
import { loadBrowse } from '$lib/server/browse';
import { queryFundingForHomepage } from '$lib/server/funding';
import { runUnifiedSearch } from '$lib/server/search-service';
import type { SearchRequest } from '$lib/server/search-contracts';

describe.runIf(Boolean(process.env.DATABASE_URL))('PostgreSQL search', () => {
	it('filters and paginates listed records and immediately reflects moderation', async () => {
		const key = crypto.randomUUID();
		const inserted = await db
			.insert(jobs)
			.values(
				['Alpha', 'Beta', 'Hidden', 'Draft', 'Expired'].map((name, i) => ({
					slug: key + i,
					title: key + ' ' + name,
					description: i === 0 ? '100%_match' : '100XXmatch',
					adminNotes: 'never show this',
					status: i === 3 ? 'draft' : 'published',
					unlisted: i === 2,
					sector: i === 0 ? 'Arts' : 'Health',
					applicationDeadline:
						i === 4
							? new Date('2000-01-01T12:00:00Z')
							: new Date('2031-01-0' + (i + 1) + 'T12:00:00Z')
				}))
			)
			.returning({ id: jobs.id, slug: jobs.slug });
		try {
			const search = (overrides: Partial<SearchRequest> = {}) =>
				runUnifiedSearch({
					surface: 'browse',
					scope: 'jobs',
					q: key,
					page: 1,
					limit: 1,
					sort: 'title',
					filters: {},
					...overrides
				});
			const first = await search();
			expect(first.pagination.total).toBe(2);
			expect(first.results[0].title).toContain('Alpha');
			expect(JSON.stringify(first)).not.toContain('never show this');
			expect((await search({ page: 2 })).results[0].title).toContain('Beta');
			expect((await search({ dateTo: '2031-01-01' })).pagination.total).toBe(1);
			expect((await search({ q: key + ' %_MATCH' })).pagination.total).toBe(1);
			const filtered = await search({ filters: { sector: ['Health'] } });
			expect(filtered.pagination.total).toBe(1);
			expect(filtered.facets.find((f) => f.key === 'sector')?.buckets).toHaveLength(2);
			await db
				.update(jobs)
				.set({ unlisted: true })
				.where(eq(jobs.slug, key + '1'));
			expect((await search({ filters: { sector: ['Health'] } })).pagination.total).toBe(0);
			const global = await search({ scope: 'all', surface: 'autocomplete' });
			expect(global.results.map((r) => r.slug)).toEqual([key + '0']);
		} finally {
			await db.delete(jobs).where(
				inArray(
					jobs.id,
					inserted.map((x) => x.id)
				)
			);
		}
	});

	it('matches suggested searches against deadlines and employers', async () => {
		const key = crypto.randomUUID();
		const grant = await db
			.insert(funding)
			.values({
				title: 'Community Arts Award',
				slug: key,
				status: 'published',
				fundingType: 'Grant',
				deadline: new Date('2031-03-01T12:00:00Z')
			})
			.returning({ id: funding.id });
		const roles = await db
			.insert(jobs)
			.values([
				{
					title: 'Water Resources Technician',
					slug: key + '-tribal',
					employerName: 'Example Tribe',
					status: 'published'
				},
				{
					title: 'Water Resources Assistant',
					slug: key + '-city',
					employerName: 'Example City',
					status: 'published'
				}
			])
			.returning({ id: jobs.id });
		const search = async (q: string, scope: 'all' | 'jobs' | 'funding' = 'all') =>
			(
				await runUnifiedSearch({
					surface: 'global',
					scope,
					q,
					page: 1,
					limit: 20,
					sort: 'relevance',
					filters: {}
				})
			).results
				.filter((result) => result.slug?.startsWith(key))
				.map((result) => result.title);
		try {
			const titles = {
				grants: await search('grant deadlines'),
				fundingSuggestion: await search('grant deadline', 'funding'),
				jobs: await search('tribal employment'),
				exact: await search('water technician', 'jobs')
			};
			expect(titles).toEqual({
				grants: ['Community Arts Award'],
				fundingSuggestion: ['Community Arts Award'],
				jobs: ['Water Resources Technician'],
				exact: ['Water Resources Technician']
			});
			await db
				.update(jobs)
				.set({ title: 'Tribal Employment Handbook Editor' })
				.where(eq(jobs.id, roles[1].id));
			expect(await search('tribal employment')).toEqual([
				'Tribal Employment Handbook Editor',
				'Water Resources Technician'
			]);
		} finally {
			await db.delete(funding).where(eq(funding.id, grant[0].id));
			await db.delete(jobs).where(
				inArray(
					jobs.id,
					roles.map((row) => row.id)
				)
			);
		}
	});

	it('sorts Toolbox publication dates newest first', async () => {
		const key = crypto.randomUUID();
		const rows = await db
			.insert(toolboxResources)
			.values([
				{
					title: key + ' Older',
					resourceType: 'resource',
					slug: key + '-older',
					publishDate: new Date('2024-01-01'),
					status: 'published'
				},
				{
					title: key + ' Newer',
					resourceType: 'resource',
					slug: key + '-newer',
					publishedAt: new Date('2025-01-01'),
					status: 'published'
				},
				{
					title: key + ' Undated',
					resourceType: 'resource',
					slug: key + '-undated',
					status: 'published'
				}
			])
			.returning({ id: toolboxResources.id });
		try {
			const result = await loadBrowse(
				new URL('https://kb.example.test/toolbox?q=' + key + '&sort=date'),
				'toolbox'
			);
			expect(result.search.results.map((item) => item.fields.slug)).toEqual([
				key + '-newer',
				key + '-older',
				key + '-undated'
			]);
		} finally {
			await db.delete(toolboxResources).where(
				inArray(
					toolboxResources.id,
					rows.map((row) => row.id)
				)
			);
		}
	});

	it('answers a very long word, such as a pasted address, with no results', async () => {
		for (const q of ['q'.repeat(300), 'https://example.org/' + 'abcdefghij'.repeat(30)]) {
			const found = await runUnifiedSearch({
				surface: 'autocomplete',
				scope: 'all',
				q,
				page: 1,
				limit: 5,
				sort: 'relevance',
				filters: {}
			});
			expect(found.results).toEqual([]);
		}
	});

	it('applies funding deadlines to results and counts, hiding past-deadline rounds but keeping rolling ones', async () => {
		const key = crypto.randomUUID();
		const rows = await db
			.insert(funding)
			.values(
				['open', 'rolling', 'open'].map((applicationStatus, i) => ({
					title: key + ' ' + i,
					slug: key + i,
					status: 'published',
					applicationStatus,
					deadline: i === 2 ? null : new Date('2000-01-01T12:00:00Z')
				}))
			)
			.returning({ id: funding.id });
		try {
			const search = (status: string[]) =>
				runUnifiedSearch({
					surface: 'browse',
					scope: 'funding',
					q: key,
					page: 1,
					limit: 10,
					sort: 'title',
					filters: { status }
				});
			const active = await search(['open', 'rolling']);
			expect(active.results.map((r) => r.slug)).toEqual([key + '1', key + '2']);
			expect(active.facets.find((f) => f.key === 'status')?.buckets).not.toContainEqual(
				expect.objectContaining({ value: 'closed' })
			);
			// Expired listings never show in search, matching the funding page.
			expect((await search(['closed'])).results).toEqual([]);
			expect((await search([])).pagination.total).toBe(2);
		} finally {
			await db.delete(funding).where(
				inArray(
					funding.id,
					rows.map((r) => r.id)
				)
			);
		}
	});

	it('orders real upcoming grant deadlines ahead of expired-round rolling grants without hiding rolling ones, keeps open/rolling counts separate, and redirects past-the-end pages', async () => {
		const key = crypto.randomUUID();
		const rows = await db
			.insert(funding)
			.values([
				{
					title: `${key} Rolling Past Round`,
					slug: `${key}-rolling-past`,
					status: 'published',
					applicationStatus: 'rolling',
					deadline: new Date('2020-04-16T12:00:00Z')
				},
				{
					title: `${key} Soonest Real Deadline`,
					slug: `${key}-soon`,
					status: 'published',
					applicationStatus: 'open',
					deadline: new Date('2031-02-01T12:00:00Z')
				},
				{
					title: `${key} Later Real Deadline`,
					slug: `${key}-later`,
					status: 'published',
					applicationStatus: 'open',
					deadline: new Date('2031-05-01T12:00:00Z')
				}
			])
			.returning({ id: funding.id });

		try {
			const res = await runUnifiedSearch({
				surface: 'browse',
				scope: 'funding',
				q: key,
				page: 1,
				limit: 10,
				sort: 'date',
				filters: { status: ['open', 'rolling'] }
			});
			// Real upcoming deadlines rank first ascending; expired-round rolling stays visible after them.
			expect(res.results.map((r) => r.slug)).toEqual([
				`${key}-soon`,
				`${key}-later`,
				`${key}-rolling-past`
			]);
			// Open and rolling facet counts stay distinct (never double-counted).
			const statusFacet = res.facets.find((f) => f.key === 'status')?.buckets ?? [];
			expect(statusFacet).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ value: 'open', count: 2 }),
					expect.objectContaining({ value: 'rolling', count: 1 })
				])
			);

			// Homepage deadline sort follows the same order.
			const home = await queryFundingForHomepage({
				limit: 10,
				sortBy: 'deadline',
				sortDir: 'asc',
				futureOnly: true,
				searchQuery: key
			});
			expect(home.map((item) => item.slug)).toEqual([
				`${key}-soon`,
				`${key}-later`,
				`${key}-rolling-past`
			]);

			// Requesting a past-the-end browse page redirects cleanly to page 1.
			await expect(
				loadBrowse(new URL(`http://localhost/funding?q=${key}&page=999`), 'funding')
			).rejects.toMatchObject({ status: 302, location: `/funding?q=${key}` });
		} finally {
			await db.delete(funding).where(
				inArray(
					funding.id,
					rows.map((r) => r.id)
				)
			);
		}
	});

	it('includes event dates and sold-out status in global search results and excludes past events', async () => {
		const key = crypto.randomUUID();
		const inserted = await db
			.insert(events)
			.values([
				{
					slug: `${key}-upcoming`,
					title: `${key} Upcoming Gathering`,
					status: 'published',
					location: 'Sacramento, CA',
					region: 'California',
					type: 'Conference',
					soldOut: true,
					startDate: new Date('2031-03-15T18:00:00Z')
				},
				{
					slug: `${key}-past`,
					title: `${key} Past Gathering`,
					status: 'published',
					location: 'Sacramento, CA',
					region: 'California',
					startDate: new Date('2020-03-15T18:00:00Z')
				}
			])
			.returning({ id: events.id });

		try {
			const res = await runUnifiedSearch({
				surface: 'global',
				scope: 'all',
				q: key,
				page: 1,
				limit: 10,
				sort: 'relevance',
				filters: {}
			});
			const eventGroup = res.groups.find((g) => g.key === 'events');
			expect(eventGroup?.results.map((r) => r.slug)).toEqual([`${key}-upcoming`]);
			const subtitle = eventGroup?.results[0]?.presentation.subtitle ?? '';
			expect(subtitle).toContain('Mar 15');
			expect(subtitle).toContain('Sold out');
		} finally {
			await db.delete(events).where(
				inArray(
					events.id,
					inserted.map((r) => r.id)
				)
			);
		}
	});

	it('filters by the Pacific calendar day, and keeps date-only events on their stored day', async () => {
		const key = crypto.randomUUID();
		const event = (slug: string, startDate: string) => ({
			slug: `${key}-${slug}`,
			title: `${key} ${slug}`,
			status: 'published' as const,
			startDate: new Date(startDate)
		});
		const inserted = await db
			.insert(events)
			.values([
				// Sunday 8 June 2031, 7:00 PM Pacific: already Monday in UTC.
				event('sunday-evening', '2031-06-09T02:00:00Z'),
				// Sunday 8 June 2031, 12:30 AM Pacific.
				event('sunday-just-after-midnight', '2031-06-08T07:30:00Z'),
				// Saturday 7 June 2031, 9:00 PM Pacific: already Sunday in UTC.
				event('saturday-evening', '2031-06-08T04:00:00Z'),
				// Date-only, stored at UTC midnight: Sunday 8 June.
				event('date-only-sunday', '2031-06-08T00:00:00Z'),
				event('monday-morning', '2031-06-09T16:00:00Z')
			])
			.returning({ id: events.id });

		try {
			const res = await runUnifiedSearch({
				surface: 'global',
				scope: 'events',
				q: key,
				page: 1,
				limit: 10,
				sort: 'relevance',
				dateFrom: '2031-06-08',
				dateTo: '2031-06-08',
				filters: {}
			});
			const slugs = res.groups.flatMap((group) => group.results.map((result) => result.slug));
			expect(slugs.sort()).toEqual(
				['date-only-sunday', 'sunday-evening', 'sunday-just-after-midnight'].map(
					(slug) => `${key}-${slug}`
				)
			);
		} finally {
			await db.delete(events).where(
				inArray(
					events.id,
					inserted.map((r) => r.id)
				)
			);
		}
	});
});
