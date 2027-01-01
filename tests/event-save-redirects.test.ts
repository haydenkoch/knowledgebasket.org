import { eq, inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

// Review 2, P2-2: redirects were written before the event update, so a save that failed
// (slug already taken) or was refused (another reviewer changed it) still moved old links.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'a failed or refused event save leaves its old links alone',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, eventSlugRedirects } = await import('$lib/server/db/schema');
		const { createEvent, updateEvent, getRedirectToSlug } = await import('$lib/server/events');
		const marker = crypto.randomUUID();
		const first = await createEvent({
			title: 'First ' + marker,
			startDate: '2099-06-10T18:00:00.000Z'
		});
		const second = await createEvent({
			title: 'Second ' + marker,
			startDate: '2099-06-11T18:00:00.000Z'
		});
		const renamed = `renamed-${marker}`;
		try {
			// Renaming onto an occupied slug fails on the unique index.
			await expect(updateEvent(first.id, { slug: second.slug! })).rejects.toThrow();
			expect(await getRedirectToSlug(first.slug!)).toBeNull();

			// A save refused by the revision guard (409) changes nothing either.
			expect(await updateEvent(first.id, { slug: renamed }, undefined, 'rejected')).toBeNull();
			expect(await getRedirectToSlug(first.slug!)).toBeNull();
			const [row] = await db
				.select({ slug: events.slug })
				.from(events)
				.where(eq(events.id, first.id));
			expect(row!.slug).toBe(first.slug);

			// A successful rename still leaves a redirect behind.
			await updateEvent(first.id, { slug: renamed });
			expect(await getRedirectToSlug(first.slug!)).toBe(renamed);
		} finally {
			await db
				.delete(eventSlugRedirects)
				.where(inArray(eventSlugRedirects.fromSlug, [first.slug!, second.slug!, renamed]));
			await db.delete(events).where(inArray(events.id, [first.id, second.id]));
		}
	}
);
