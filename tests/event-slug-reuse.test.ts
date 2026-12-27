import { eq, inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

// A new event could take the address another event used to have. Old links,
// bookmarks and calendar entries for the first event then opened the new one.
it.runIf(Boolean(process.env.DATABASE_URL))(
	"a new event does not take another event's old address",
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, eventSlugRedirects } = await import('$lib/server/db/schema');
		const { createEvent, updateEvent } = await import('$lib/server/events');
		const marker = crypto.randomUUID();
		const title = 'Powwow ' + marker;
		const first = await createEvent({ title, startDate: '2099-06-10T18:00:00.000Z' });
		const oldSlug = first.slug!;
		const ids = [first.id];
		try {
			await updateEvent(first.id, { slug: oldSlug + '-2099' });
			const second = await createEvent({ title, startDate: '2100-06-10T18:00:00.000Z' });
			ids.push(second.id);
			expect(second.slug).not.toBe(oldSlug);
		} finally {
			await db.delete(eventSlugRedirects).where(eq(eventSlugRedirects.fromSlug, oldSlug));
			await db.delete(events).where(inArray(events.id, ids));
		}
	}
);
