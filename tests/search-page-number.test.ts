import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { db } from '../src/lib/server/db';
import { events } from '../src/lib/server/db/schema';
import type { SearchResponse } from '../src/lib/server/search-contracts';
import { load } from '../src/routes/search/+page.server';

type LoadEvent = Parameters<typeof load>[0];
const visit = (path: string) =>
	Promise.resolve(load({ url: new URL(`https://kb.example.com${path}`) } as LoadEvent)).then(
		() => null,
		(thrown: { status?: number; location?: string }) => thrown
	);

describe.runIf(Boolean(process.env.DATABASE_URL))('search page numbers', () => {
	it('drops a page number from an all-sections search, which has no later pages', async () => {
		expect(await visit('/search?q=a&page=2')).toMatchObject({
			status: 302,
			location: '/search?q=a'
		});
		expect(await visit('/search?q=a')).toBeNull();
	});

	it('sends a page past the end of one section back to its last page', async () => {
		expect(await visit('/search?q=zzzznothing&scope=jobs&page=9')).toMatchObject({
			status: 302,
			location: '/search?q=zzzznothing&scope=jobs'
		});
	});

	it('looks for nothing until there is a word, a section or a date', async () => {
		const slug = crypto.randomUUID();
		await db.insert(events).values({
			slug,
			title: slug,
			status: 'published',
			startDate: new Date('2031-01-01T18:00:00Z')
		});
		const search = async (query: string) => {
			const url = new URL('https://kb.example.com/search' + query);
			return ((await load({ url } as LoadEvent)) as { search: SearchResponse }).search;
		};
		try {
			for (const query of ['', '?q=a', '?q=+a+', '?sort=date', '?coil=sources', '?region=x'])
				expect((await search(query)).pagination.total, query).toBe(0);
			expect(await search('?q=a')).toMatchObject({ query: 'a', readiness: { state: 'ready' } });

			for (const query of ['?coil=events', '?from=2030-01-01', '?to=2032-01-01', '?q=' + slug])
				expect((await search(query)).pagination.total, query).toBeGreaterThan(0);
		} finally {
			await db.delete(events).where(eq(events.slug, slug));
		}
	});
});
