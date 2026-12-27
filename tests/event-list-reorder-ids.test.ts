import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'reordering a list refuses ids that are not exactly the events in it',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, eventLists } = await import('$lib/server/db/schema');
		const { addEventToList, createList, getListEventIds } = await import('$lib/server/event-lists');
		const { actions } = await import('../src/routes/admin/events/lists/[id]/+page.server');
		const { eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const list = (await createList({ slug: 'list-' + marker, title: marker }))!;
		const rows = await db
			.insert(events)
			.values(['a', 'b', 'c'].map((name) => ({ title: name, slug: name + '-' + marker })))
			.returning({ id: events.id });
		const [a, b, outside] = rows.map((row) => row.id);
		const reorder = (ids: string[], loaded: string[] = []) => {
			const body = new FormData();
			body.set('orderedIds', ids.join(','));
			body.set('loadedIds', loaded.join(','));
			return actions.reorder({
				request: new Request('http://localhost/admin', { method: 'POST', body }),
				params: { id: list.id },
				locals: { user: { id: 'staff-1', role: 'admin' } }
			} as never);
		};
		try {
			await addEventToList(list.id, a);
			await addEventToList(list.id, b);
			const before = await getListEventIds(list.id);

			for (const ids of [[a], [a, a], [a, outside], [a, b, outside], [a, 'not-an-id']]) {
				expect(await reorder(ids)).toMatchObject({ status: 409 });
				expect(await getListEventIds(list.id)).toEqual(before);
			}

			const reversed = [...before].reverse();
			expect(await reorder(reversed, before)).toMatchObject({ success: true });
			expect(await getListEventIds(list.id)).toEqual(reversed);

			// Someone who opened the page before that order was saved.
			expect(await reorder(before, before)).toMatchObject({ status: 409 });
			expect(await getListEventIds(list.id)).toEqual(reversed);

			// An event they added meanwhile is no reason to refuse their own order.
			await addEventToList(list.id, outside);
			expect(await reorder([outside, ...before], reversed)).toMatchObject({ success: true });
		} finally {
			await db.delete(eventLists).where(eq(eventLists.id, list.id));
			await db.delete(events).where(inArray(events.id, [a, b, outside]));
		}
	}
);
