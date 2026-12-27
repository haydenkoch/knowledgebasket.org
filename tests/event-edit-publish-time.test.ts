import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'saving a published or cancelled event keeps its exact publish time',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, user } = await import('$lib/server/db/schema');
		const { actions } = await import('../src/routes/admin/events/[id]/+page.server');
		const { eq } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const publishedAt = new Date('2026-03-04T15:30:00.000Z');
		const staff = crypto.randomUUID();
		await db.insert(user).values({ id: staff, name: 'Staff', email: staff + '@example.test' });
		const [{ id }] = await db
			.insert(events)
			.values({ title: marker, slug: marker, status: 'published', unlisted: true, publishedAt })
			.returning({ id: events.id });
		try {
			for (const status of ['published', 'cancelled']) {
				const body = new FormData();
				for (const [key, value] of Object.entries({ title: marker, status, unlisted: 'on' }))
					body.set(key, value);
				// The editor sends the revision it loaded.
				const [loaded] = await db
					.select({ updatedAt: events.updatedAt })
					.from(events)
					.where(eq(events.id, id));
				body.set('loadedUpdatedAt', loaded.updatedAt.toISOString());
				const result = await actions.update({
					request: new Request('http://localhost/admin', { method: 'POST', body }),
					params: { id },
					locals: { user: { id: staff, role: 'admin' } }
				} as never);
				expect(result).toMatchObject({ success: true });
				const [row] = await db
					.select({ publishedAt: events.publishedAt })
					.from(events)
					.where(eq(events.id, id));
				expect(row.publishedAt?.toISOString()).toBe(publishedAt.toISOString());
			}
		} finally {
			await db.delete(events).where(eq(events.id, id));
			await db.delete(user).where(eq(user.id, staff));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'the editor refuses a parent from below the event in its own series',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, user } = await import('$lib/server/db/schema');
		const { actions } = await import('../src/routes/admin/events/[id]/+page.server');
		const { eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const staff = crypto.randomUUID();
		await db.insert(user).values({ id: staff, name: 'Staff', email: staff + '@example.test' });
		const row = (name: string, parentEventId: string | null = null) =>
			db
				.insert(events)
				.values({ title: name, slug: `${marker}-${name}`, status: 'draft', parentEventId })
				.returning({ id: events.id })
				.then(([inserted]) => inserted.id);
		// top > middle > bottom
		const top = await row('top');
		const middle = await row('middle', top);
		const bottom = await row('bottom', middle);
		const ids = [top, middle, bottom];
		const setParent = async (id: string, parentEventId: string) => {
			const [loaded] = await db
				.select({ title: events.title, updatedAt: events.updatedAt })
				.from(events)
				.where(eq(events.id, id));
			const body = new FormData();
			body.set('title', loaded.title);
			body.set('status', 'draft');
			body.set('parentEventId', parentEventId);
			body.set('loadedUpdatedAt', loaded.updatedAt.toISOString());
			return actions.update({
				request: new Request('http://localhost/admin', { method: 'POST', body }),
				params: { id },
				locals: { user: { id: staff, role: 'admin' } }
			} as never);
		};
		const parentOf = async (id: string) =>
			(await db.select({ parent: events.parentEventId }).from(events).where(eq(events.id, id)))[0]
				.parent;
		try {
			for (const below of [bottom, middle, top]) {
				expect(await setParent(top, below)).toMatchObject({ status: 409 });
			}
			expect(await parentOf(top)).toBeNull();
			// Moving an event under an unrelated one still works.
			const other = await row('other');
			ids.push(other);
			expect(await setParent(bottom, other)).toMatchObject({ success: true });
			expect(await parentOf(bottom)).toBe(other);
		} finally {
			await db.update(events).set({ parentEventId: null }).where(inArray(events.id, ids));
			await db.delete(events).where(inArray(events.id, ids));
			await db.delete(user).where(eq(user.id, staff));
		}
	}
);
