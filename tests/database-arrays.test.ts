import { inArray, sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { loadBrowse } from '$lib/server/browse';
import { db } from '$lib/server/db';
import { funding } from '$lib/server/db/schema';

const tags = [
	'plain',
	'land, water',
	'land\\, water',
	'the "old" way',
	'\\"',
	'{braces}',
	'ʻāina',
	'two\nlines',
	' spaced ',
	'',
	'NULL'
];

it.runIf(Boolean(process.env.DATABASE_URL))(
	'sends and returns lists of text and ids in raw SQL',
	async () => {
		const ids = [crypto.randomUUID(), crypto.randomUUID()];
		for (const [list, type] of [
			[tags, 'text[]'],
			[[], 'text[]'],
			[ids, 'uuid[]'],
			[[], 'uuid[]']
		] as const) {
			const [row] = await db.execute(sql`
				select ${sql.param(list)}::${sql.raw(type)} as whole,
					(select array_agg(item) from unnest(${sql.param(list)}::${sql.raw(type)}) item) as grouped,
					cardinality(${sql.param(list)}::${sql.raw(type)}) as size
			`);
			expect(row).toEqual({ whole: list, grouped: list.length ? list : null, size: list.length });
		}
		const [none] = await db.execute(sql`select null::text[] as list`);
		expect(none).toEqual({ list: null });
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'saves, reads and filters by lists whose values hold commas, quotes and braces',
	async () => {
		const key = crypto.randomUUID();
		const row = (name: string, eligibilityTypes: string[], tags: string[] | null) => ({
			slug: `${name}-${key}`,
			title: `${name} ${key}`,
			status: 'published',
			publishedAt: new Date(),
			eligibilityTypes,
			tags
		});
		const rows = await db
			.insert(funding)
			.values([
				row('Comma', ['Tribes, nations'], tags),
				row('Quote', ['A "B" group'], []),
				row('Other', ['Schools'], null)
			])
			.returning({ id: funding.id, tags: funding.tags });
		try {
			expect(rows.map((saved) => saved.tags)).toEqual([tags, [], null]);
			const query = new URLSearchParams({ q: key, sort: 'title' });
			query.append('eligibilityType', 'Tribes, nations');
			query.append('eligibilityType', 'A "B" group');
			const { search } = await loadBrowse(new URL(`http://localhost/funding?${query}`), 'funding');
			expect(search.results.map((result) => result.title.split(' ')[0])).toEqual([
				'Comma',
				'Quote'
			]);
		} finally {
			await db.delete(funding).where(
				inArray(
					funding.id,
					rows.map((saved) => saved.id)
				)
			);
		}
	}
);
