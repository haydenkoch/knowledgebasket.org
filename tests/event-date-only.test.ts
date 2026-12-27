import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'a date-only event stays on its day and upcoming through it',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		const { createEvent, getEvents } = await import('$lib/server/events');
		const { eq } = await import('drizzle-orm');
		// The public submit form sends YYYY-MM-DD with no time.
		const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Los_Angeles' });
		const created = await createEvent({
			title: 'Date only ' + crypto.randomUUID(),
			startDate: today,
			status: 'published',
			publishedAt: new Date()
		});
		try {
			const [item] = await getEvents({ ids: [created.id], futureOnly: true });
			expect(item?.startDate).toBe(today);
		} finally {
			await db.delete(events).where(eq(events.id, created.id));
		}
	}
);
