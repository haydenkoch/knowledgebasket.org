import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'approving an event keeps its exact publish time',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, user } = await import('$lib/server/db/schema');
		const { approveEvent } = await import('$lib/server/events');
		const { eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const publishedAt = new Date('2026-03-04T15:30:00.000Z');
		const reviewer = crypto.randomUUID();
		await db
			.insert(user)
			.values({ id: reviewer, name: 'Staff', email: reviewer + '@example.test' });
		const [approved] = await db
			.insert(events)
			.values([
				{
					title: 'Approve ' + marker,
					slug: 'approve-' + marker,
					status: 'published',
					publishedAt,
					startDate: new Date('2099-01-01T18:00:00Z')
				}
			])
			.returning({ id: events.id });
		try {
			await approveEvent(approved.id, reviewer);
			const rows = await db
				.select({ id: events.id, publishedAt: events.publishedAt })
				.from(events)
				.where(inArray(events.id, [approved.id]));
			for (const row of rows)
				expect(row.publishedAt?.toISOString()).toBe(publishedAt.toISOString());
		} finally {
			await db.delete(events).where(inArray(events.id, [approved.id]));
			await db.delete(user).where(eq(user.id, reviewer));
		}
	}
);
