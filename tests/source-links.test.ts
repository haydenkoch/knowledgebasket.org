import { inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { db } from '$lib/server/db';
import { canonicalRecords, sourceRecordLinks, sources } from '$lib/server/db/schema';
import { readSourceLinks, sourceItemKey } from '$lib/server/ingestion/dedupe';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'finds the link of each item by its id, or by its URL only when it has no id',
	async () => {
		const key = crypto.randomUUID();
		const [source, other] = await db
			.insert(sources)
			.values(
				['a', 'b'].map((name) => ({
					name: `${name} ${key}`,
					slug: `${name}-${key}`,
					sourceUrl: `https://example.com/${name}-${key}`
				}))
			)
			.returning({ id: sources.id });
		const titles = ['never synced', 'synced last', 'synced first', 'by url', 'has an id', 'other'];
		const records = await db
			.insert(canonicalRecords)
			.values(
				titles.map((canonicalTitle) => ({
					coil: 'events' as const,
					publishedRecordId: crypto.randomUUID(),
					canonicalTitle
				}))
			)
			.returning({ id: canonicalRecords.id });
		const url = 'https://example.com/item';
		const link = (at: number, sourceItemId: string | null, lastSync?: string, from = source) => ({
			sourceId: from!.id,
			canonicalRecordId: records[at]!.id,
			sourceItemId,
			sourceItemUrl: url,
			lastSyncAt: lastSync ? new Date(lastSync) : null
		});
		try {
			await db
				.insert(sourceRecordLinks)
				.values([
					link(0, 'one'),
					link(1, 'one', '2026-02-02'),
					link(2, 'one', '2026-01-01'),
					link(3, null, '2026-01-01'),
					link(4, 'two', '2026-03-03'),
					link(5, 'one', '2026-04-04', other)
				]);
			const items = [
				{ sourceItemId: 'one', sourceItemUrl: url },
				{ sourceItemId: null, sourceItemUrl: url },
				{ sourceItemId: 'missing', sourceItemUrl: url },
				{ sourceItemId: null, sourceItemUrl: null }
			];
			const links = await readSourceLinks(source!.id, items);
			expect(items.map((item) => links.get(sourceItemKey(item) ?? '')?.canonicalTitle)).toEqual([
				'synced last',
				'by url',
				undefined,
				undefined
			]);
		} finally {
			await db.delete(sources).where(inArray(sources.id, [source!.id, other!.id]));
			await db.delete(canonicalRecords).where(
				inArray(
					canonicalRecords.id,
					records.map((record) => record.id)
				)
			);
		}
	}
);
