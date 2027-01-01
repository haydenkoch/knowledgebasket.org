import { expect, it } from 'vitest';
import { byFeatured } from '$lib/utils/format';

it('Featured first keeps the order staff chose, then the rest by date', () => {
	const sorted = [
		{ id: 'later', startDate: '2026-09-01' },
		{ id: 'sooner', startDate: '2026-08-01' },
		{ id: 'switched on', startDate: '2026-12-01', featured: true },
		{ id: 'second', startDate: '2026-07-01', featured: true, featuredOrder: 1 },
		{ id: 'undated' },
		{ id: 'first', startDate: '2026-11-01', featured: true, featuredOrder: 0 }
	].sort(byFeatured);
	expect(sorted.map(({ id }) => id)).toEqual([
		'first',
		'second',
		'switched on',
		'sooner',
		'later',
		'undated'
	]);
});

it.runIf(Boolean(process.env.DATABASE_URL))(
	'the Events page gives the Featured list its order',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { inArray } = await import('drizzle-orm');
		const lists = await import('$lib/server/event-lists');
		const { load } = await import('../src/routes/events/+page.server');
		const marker = crypto.randomUUID();
		const soon = (days: number) => new Date(Date.now() + days * 86_400_000);
		const rows = await db
			.insert(events)
			.values(
				[1, 2, 3].map((n) => ({
					slug: `${marker}-${n}`,
					title: `${marker} ${n}`,
					status: 'published' as const,
					startDate: soon(n)
				}))
			)
			.returning({ id: events.id });
		const [a, b, c] = rows.map(({ id }) => id);
		const existing = await lists.getListBySlug('featured');
		const list = existing ?? (await lists.createList({ slug: 'featured', title: 'Featured' }))!;
		try {
			await lists.addEventToList(list.id, b);
			await lists.addEventToList(list.id, a);
			const page = await load({ url: new URL('http://localhost/events') } as never);
			const shown = (page as { events: { id: string; featured?: boolean }[] }).events
				.filter(({ id }) => [a, b, c].includes(id))
				.sort(byFeatured);
			expect(shown.map(({ id }) => id)).toEqual([b, a, c]);
			expect(shown.map(({ featured }) => !!featured)).toEqual([true, true, false]);
		} finally {
			await db.delete(events).where(inArray(events.id, [a, b, c]));
			if (!existing) await lists.deleteList(list.id);
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'reordering a curated list never drops events from it',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, eventLists } = await import('$lib/server/db/schema');
		const { inArray, eq } = await import('drizzle-orm');
		const lists = await import('$lib/server/event-lists');
		const marker = `kbhunt-order-${crypto.randomUUID()}`;
		const eventIds: string[] = [];
		let listId: string | undefined;
		try {
			for (const n of [1, 2, 3]) {
				const [row] = await db
					.insert(events)
					.values({ slug: `${marker}-${n}`, title: `${marker} ${n}` })
					.returning({ id: events.id });
				eventIds.push(row.id);
			}
			const [a, b, c] = eventIds;
			const list = await lists.createList({ slug: marker, title: marker });
			listId = list!.id;
			for (const id of eventIds) await lists.addEventToList(listId, id);

			// A repeated id (double submit) used to fail after the list was emptied.
			await lists.setListEventOrder(listId, [b, b, a]).catch(() => {});
			// c was added after the reordering page loaded: it stays, after the others.
			expect(await lists.getListEventIds(listId)).toEqual([b, a, c]);

			// An id that is not an event at all leaves the list as it was.
			await lists.setListEventOrder(listId, [c, 'not-an-id', a]).catch(() => {});
			expect((await lists.getListEventIds(listId)).sort()).toEqual([...eventIds].sort());

			await lists.setListEventOrder(listId, [c, a, b]);
			expect(await lists.getListEventIds(listId)).toEqual([c, a, b]);
		} finally {
			if (listId) await db.delete(eventLists).where(eq(eventLists.id, listId));
			if (eventIds.length) await db.delete(events).where(inArray(events.id, eventIds));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'a list followed as a calendar shows what is coming first and finished events last',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { inArray } = await import('drizzle-orm');
		const lists = await import('$lib/server/event-lists');
		const { load } = await import('../src/routes/admin/events/lists/[id]/+page.server');
		const marker = crypto.randomUUID();
		const list = (await lists.createList({ slug: marker, title: marker }))!;
		const days = [-9, 40, null, -2, 5];
		const rows = await db
			.insert(events)
			.values(
				days.map((n) => ({
					slug: `${marker}${n}`,
					title: String(n),
					startDate: n === null ? null : new Date(Date.now() + n * 86_400_000)
				}))
			)
			.returning({ id: events.id });
		const ids = rows.map(({ id }) => id);
		try {
			for (const id of ids) await lists.addEventToList(list.id, id);
			const page = await load({
				url: new URL('http://localhost/admin/events/lists/x'),
				params: { id: list.id },
				locals: { user: { id: 'staff-1', role: 'admin' } }
			} as never);
			expect(
				(page as { listEvents: { title: string }[] }).listEvents.map(({ title }) => title)
			).toEqual(['5', '40', 'null', '-2', '-9']);
		} finally {
			await lists.deleteList(list.id);
			await db.delete(events).where(inArray(events.id, ids));
		}
	}
);
