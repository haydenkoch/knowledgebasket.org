import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

// Notification settings and the personal calendar link are created on first
// use. Two reads at once (a page and its layout, or two notices for one member)
// both tried to create the row, and the second failed on the unique constraint.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'two first reads at once of notification settings or the calendar link both succeed',
	async () => {
		const { db } = await import('$lib/server/db');
		const { notificationPreferences, personalCalendarFeeds, user } =
			await import('$lib/server/db/schema');
		const { getUserNotificationPreferences, getPersonalCalendarFeed } =
			await import('$lib/server/personalization');
		const userId = crypto.randomUUID();
		await db.insert(user).values({ id: userId, name: 'Member', email: userId + '@example.test' });
		try {
			for (let attempt = 0; attempt < 3; attempt += 1) {
				await db.delete(notificationPreferences).where(eq(notificationPreferences.userId, userId));
				await db.delete(personalCalendarFeeds).where(eq(personalCalendarFeeds.userId, userId));
				const prefs = await Promise.all([
					getUserNotificationPreferences(userId),
					getUserNotificationPreferences(userId)
				]);
				expect(prefs[0].id).toBe(prefs[1].id);
				const feeds = await Promise.all([
					getPersonalCalendarFeed(userId),
					getPersonalCalendarFeed(userId)
				]);
				expect(feeds[0].token).toBe(feeds[1].token);
			}
		} finally {
			await db.delete(user).where(eq(user.id, userId));
		}
	}
);
