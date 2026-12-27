import type { EventItem } from '$lib/data/kb';
import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'loads the month slider and a linked archive range without shipping the intervening years',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { getEvents } = await import('$lib/server/events');
		const { load } = await import('../src/routes/events/+page.server');
		const { inArray } = await import('drizzle-orm');
		const now = new Date();
		const month = (offset: number) =>
			new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 15));
		const title = crypto.randomUUID();
		const seed = (offset: number) => ({
			title,
			slug: crypto.randomUUID(),
			startDate: month(offset)
		});
		const rows = await db
			.insert(events)
			.values([
				...Array.from({ length: 121 }, (_, i) => seed(i - 60)),
				{ ...seed(-54), endDate: month(1) },
				{ ...seed(1), unlisted: true },
				{ ...seed(1), status: 'pending' },
				{ ...seed(1), startDate: null }
			])
			.returning({ id: events.id });
		const ids = rows.map((row) => row.id);
		try {
			const read = async (query = '') => {
				const url = new URL('http://localhost/events' + query);
				const result = await load({ url } as never);
				const items: EventItem[] = result?.events ?? [];
				expect(result?.dataUnavailable).toBe(false);
				return items.filter((item) => item.title === title).map((item) => item.id);
			};
			const ordinary = await read();
			expect(ordinary).toContain(rows[121].id);
			expect(ordinary).toEqual(expect.arrayContaining(rows.slice(48, 73).map((r) => r.id)));
			expect(ordinary).toHaveLength(28);
			for (const offset of [-48, 48]) {
				const date = month(offset).toISOString();
				const linked = await read('?from=' + date + '&to=' + date);
				expect(linked.sort()).toEqual([...ordinary, rows[offset + 60].id].sort());
			}
			expect(await read('?from=bad&to=bad')).toEqual(ordinary);
			expect(await getEvents({ ids })).toHaveLength(123);
		} finally {
			await db.delete(events).where(inArray(events.id, ids));
		}
	}
);
