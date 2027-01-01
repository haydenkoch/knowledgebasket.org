import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'pages staff events with equal sort values without repeats or gaps',
	async () => {
		const { db } = await import('../src/lib/server/db');
		const { events } = await import('../src/lib/server/db/schema');
		const { getEventsForAdmin } = await import('../src/lib/server/events');
		const { inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const updatedAt = new Date('2027-01-01T00:00:00.000Z');
		const rows = await db
			.insert(events)
			.values(
				Array.from({ length: 4 }, () => ({
					title: `Export order ${marker}`,
					slug: crypto.randomUUID(),
					status: 'draft',
					updatedAt
				}))
			)
			.returning({ id: events.id });
		const ids = rows.map(({ id }) => id);
		try {
			const read = async (order: 'asc' | 'desc') => {
				const seen: string[] = [];
				for (let page = 1; page <= 4; page++) {
					const result = await getEventsForAdmin({ search: marker, page, limit: 1, order });
					seen.push(...result.events.map((event) => event.id));
				}
				return seen;
			};
			const asc = await read('asc');
			expect([...asc].sort()).toEqual([...ids].sort());
			expect(await read('desc')).toEqual([...asc].reverse());
		} finally {
			await db.delete(events).where(inArray(events.id, ids));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'does not call yearly editions duplicates, and still finds a real copy',
	async () => {
		const { namesAnotherYear } = await import('../src/lib/server/events');
		const event = (title: string, day?: string, end?: string) => ({
			title,
			startDate: day ? new Date(day + 'T20:00:00Z') : null,
			endDate: end ? new Date(end + 'T20:00:00Z') : null
		});
		const yearly: [ReturnType<typeof event>, ReturnType<typeof event>][] = [
			[event('Summit 2028'), event('Summit 2029')],
			[event('Summit 2028', '2027-02-01'), event('Summit 2029', '2027-02-01')],
			[event('Summit 2028'), event('Summit', '2027-02-01')]
		];
		for (const [a, b] of yearly) {
			expect(namesAnotherYear(a, b)).toBe(true);
			expect(namesAnotherYear(b, a)).toBe(true);
		}
		const copies: [ReturnType<typeof event>, ReturnType<typeof event>][] = [
			[event('Summit'), event('Summit', '2027-02-01')],
			[event('Summit 2027'), event('Summit', '2027-02-01')],
			[event('Summit 2028'), event('Summit', '2027-12-31', '2028-01-02')],
			// Both dated: the dates decide, even when a title names the wrong year.
			[event('Summit 2028', '2027-02-01'), event('Summit', '2027-02-01')]
		];
		for (const [a, b] of copies) {
			expect(namesAnotherYear(a, b)).toBe(false);
			expect(namesAnotherYear(b, a)).toBe(false);
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'compares events up to three days apart and still checks undated records',
	async () => {
		const { db } = await import('../src/lib/server/db');
		const { events } = await import('../src/lib/server/db/schema');
		const { findDuplicates } = await import('../src/lib/server/events');
		const { inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const rows = await db
			.insert(events)
			.values(
				[1, 4, 5, null].map((day) => ({
					title: day === 4 ? marker.toUpperCase() + 's' : marker,
					slug: crypto.randomUUID(),
					status: 'pending',
					startDate: day ? new Date(Date.UTC(2030, 1, day)) : null
				}))
			)
			.returning({ id: events.id });
		const ids = rows.map(({ id }) => id);
		try {
			const groups = await findDuplicates();
			const match = groups.find(({ group }) => group.some((event) => event.id === ids[0]));
			expect(match?.group.map((event) => event.id)).toEqual([ids[0], ids[1], ids[3]]);
		} finally {
			await db.delete(events).where(inArray(events.id, ids));
		}
	}
);

it('counts edits between titles and stops once over the limit', async () => {
	const { levenshtein } = await import('../src/lib/server/events');
	expect(levenshtein('kitten', 'sitting', 9)).toBe(3);
	expect(levenshtein('kitten', 'sitting', 3)).toBe(3);
	expect(levenshtein('kitten', 'sitting', 2)).toBe(3);
	expect(levenshtein('', 'abc', 5)).toBe(3);
	expect(levenshtein('abc', '', 1)).toBe(2);
	expect(levenshtein('salmon walk', 'salmon walk', 0)).toBe(0);
	expect(levenshtein('acorn workshop', 'youth big time', 4)).toBeGreaterThan(4);
});
