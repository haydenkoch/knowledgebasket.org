import { eq, inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

// Renaming an event's link, renaming it back and then renaming it again left
// two redirects pointing at each other, so the old links bounced between two
// missing pages until the browser gave up.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'old event links follow every rename to the current page',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, eventSlugRedirects } = await import('$lib/server/db/schema');
		const { createEvent, updateEvent, getRedirectToSlug } = await import('$lib/server/events');
		const marker = crypto.randomUUID();
		const [b, c] = ['b', 'c'].map((name) => `${name}-${marker}`);
		const created = await createEvent({
			title: 'Rename ' + marker,
			startDate: '2099-06-10T18:00:00.000Z'
		});
		const a = created.slug!;
		try {
			await updateEvent(created.id, { slug: b });
			await updateEvent(created.id, { slug: a });
			await updateEvent(created.id, { slug: c });
			expect(await getRedirectToSlug(a)).toBe(c);
			expect(await getRedirectToSlug(b)).toBe(c);
			// The live link itself is never redirected away.
			expect(await getRedirectToSlug(c)).toBeNull();
		} finally {
			await db.delete(eventSlugRedirects).where(inArray(eventSlugRedirects.fromSlug, [a, b, c]));
			await db.delete(events).where(eq(events.id, created.id));
		}
	}
);
