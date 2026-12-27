import postgres from 'postgres';
import { expect, it } from 'vitest';
import { syncCuratedFunding } from '../scripts/lib/curated-funding-sync.mjs';
import { syncCuratedRedPages } from '../scripts/lib/curated-red-pages-sync.mjs';

// Each rerun wrote the starter text back over staff edits, republished listings
// staff had taken down, and deleted the ones whose address staff had changed.
it.runIf(Boolean(process.env.DATABASE_URL)).each([
	['funding', 'title', syncCuratedFunding],
	['red_pages_businesses', 'name', syncCuratedRedPages]
] as const)('a rerun leaves staff edits to %s alone', async (table, nameColumn, sync) => {
	const client = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
	const undo = new Error('undo');
	try {
		await client.begin(async (transaction) => {
			// The types drop the call form of a transaction, which is all this uses.
			const sql = transaction as unknown as typeof client;
			await sql`DELETE FROM ${sql(table)}`;
			const first = await sync(sql);
			expect(first).toMatchObject({ created: first.total, kept: 0 });

			const [edited, removed, moved] = await sql`SELECT id FROM ${sql(table)} ORDER BY slug`;
			await sql`UPDATE ${sql(table)} SET ${sql(nameColumn)} = 'Staff edit' WHERE id = ${edited.id}`;
			await sql`UPDATE ${sql(table)} SET status = 'rejected' WHERE id = ${removed.id}`;
			await sql`UPDATE ${sql(table)} SET slug = 'staff-address' WHERE id = ${moved.id}`;
			const before = await sql`SELECT * FROM ${sql(table)} ORDER BY id`;

			expect(await sync(sql)).toMatchObject({ created: 0, kept: first.total, deleted: 0 });
			expect(await sql`SELECT * FROM ${sql(table)} ORDER BY id`).toEqual(before);

			// A missing record is still added, and an old sample row still goes.
			await sql`UPDATE ${sql(table)} SET source = 'seed' WHERE id = ${moved.id}`;
			expect(await sync(sql)).toMatchObject({ created: 1, deleted: 1 });
			throw undo;
		});
	} catch (error) {
		if (error !== undo) throw error;
	} finally {
		await client.end();
	}
});
