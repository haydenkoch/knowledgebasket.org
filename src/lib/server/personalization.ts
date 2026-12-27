import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { canViewItemDetail, toPublicOrganization } from '$lib/server/public-item';
import { fundingStatusNow, jobStatusNow } from '$lib/server/content-expiry';
import { db } from '$lib/server/db';
import {
	bookmarks,
	events,
	funding,
	jobs,
	notificationPreferences,
	notifications,
	orgFollows,
	organizations,
	personalCalendarFeeds,
	redPagesBusinesses,
	toolboxResources
} from '$lib/server/db/schema';
import { BOOKMARK_ITEM_TYPES, type BookmarkItemType } from '$lib/data/kb';

type NotificationPreferencesInsert = typeof notificationPreferences.$inferInsert;
type NotificationPreferencesRow = typeof notificationPreferences.$inferSelect;

function assertBookmarkItemType(itemType: string): asserts itemType is BookmarkItemType {
	if (!(BOOKMARK_ITEM_TYPES as readonly string[]).includes(itemType)) {
		throw new Error(`Unsupported bookmark item type: ${itemType}`);
	}
}

function makeCalendarToken(): string {
	return crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
}

export async function followOrganization(userId: string, organizationId: string) {
	const [existing] = await db
		.select()
		.from(orgFollows)
		.where(and(eq(orgFollows.userId, userId), eq(orgFollows.organizationId, organizationId)))
		.limit(1);

	if (existing) return existing;

	// A double tap inserts twice; the second is the same follow, not an error.
	const [created] = await db
		.insert(orgFollows)
		.values({ userId, organizationId })
		.onConflictDoNothing()
		.returning();
	if (created) return created;
	const [raced] = await db
		.select()
		.from(orgFollows)
		.where(and(eq(orgFollows.userId, userId), eq(orgFollows.organizationId, organizationId)))
		.limit(1);
	return raced ?? null;
}

export async function unfollowOrganization(userId: string, organizationId: string) {
	const [removed] = await db
		.delete(orgFollows)
		.where(and(eq(orgFollows.userId, userId), eq(orgFollows.organizationId, organizationId)))
		.returning();
	return removed ?? null;
}

export async function isFollowingOrganization(userId: string | undefined, organizationId: string) {
	if (!userId) return false;
	const [row] = await db
		.select({ id: orgFollows.id })
		.from(orgFollows)
		.where(and(eq(orgFollows.userId, userId), eq(orgFollows.organizationId, organizationId)))
		.limit(1);
	return Boolean(row);
}

export async function getFollowedOrganizations(userId: string) {
	const rows = await db
		.select({
			followedAt: orgFollows.createdAt,
			organization: organizations
		})
		.from(orgFollows)
		.innerJoin(organizations, eq(orgFollows.organizationId, organizations.id))
		.where(eq(orgFollows.userId, userId))
		.orderBy(organizations.name);

	return rows.map((row) => ({ ...row, organization: toPublicOrganization(row.organization) }));
}

export async function toggleBookmark(userId: string, itemType: BookmarkItemType, itemId: string) {
	assertBookmarkItemType(itemType);
	const [existing] = await db
		.select()
		.from(bookmarks)
		.where(
			and(
				eq(bookmarks.userId, userId),
				eq(bookmarks.itemType, itemType),
				eq(bookmarks.itemId, itemId)
			)
		)
		.limit(1);

	if (existing) {
		await db.delete(bookmarks).where(eq(bookmarks.id, existing.id));
		return { bookmarked: false };
	}

	await db.insert(bookmarks).values({ userId, itemType, itemId }).onConflictDoNothing();
	return { bookmarked: true };
}

export async function isBookmarked(
	userId: string | undefined,
	itemType: BookmarkItemType,
	itemId: string
) {
	if (!userId) return false;
	const [bookmark] = await db
		.select({ id: bookmarks.id })
		.from(bookmarks)
		.where(
			and(
				eq(bookmarks.userId, userId),
				eq(bookmarks.itemType, itemType),
				eq(bookmarks.itemId, itemId)
			)
		)
		.limit(1);
	return Boolean(bookmark);
}

/** What the member saved, newest first, with only what the saved page shows of each item. */
export async function getUserBookmarks(userId: string) {
	const itemIs = (itemType: BookmarkItemType, id: AnyPgColumn) =>
		and(eq(bookmarks.itemType, itemType), eq(id, bookmarks.itemId));
	const rows = await db
		.select({
			bookmark: bookmarks,
			slug: sql<string>`coalesce(${events.slug}, ${funding.slug}, ${jobs.slug}, ${redPagesBusinesses.slug}, ${toolboxResources.slug})`,
			title: sql<
				string | null
			>`coalesce(${events.title}, ${funding.title}, ${jobs.title}, ${redPagesBusinesses.name}, ${toolboxResources.title})`,
			status: sql<string>`coalesce(${events.status}, ${fundingStatusNow}, ${jobStatusNow}, ${redPagesBusinesses.status}, ${toolboxResources.status})`,
			// An expired listing counts as published once, as asOfNow has it.
			publishedAt: sql<string | null>`coalesce(
				${events.publishedAt}, ${funding.publishedAt}, ${jobs.publishedAt},
				${redPagesBusinesses.publishedAt}, ${toolboxResources.publishedAt},
				case when ${funding.status} = 'published' then ${funding.createdAt} end,
				case when ${jobs.status} = 'published' then ${jobs.createdAt} end)`
		})
		.from(bookmarks)
		.leftJoin(events, itemIs('event', events.id))
		.leftJoin(funding, itemIs('funding', funding.id))
		.leftJoin(jobs, itemIs('job', jobs.id))
		.leftJoin(redPagesBusinesses, itemIs('redpage', redPagesBusinesses.id))
		.leftJoin(toolboxResources, itemIs('toolbox', toolboxResources.id))
		.where(eq(bookmarks.userId, userId))
		.orderBy(desc(bookmarks.createdAt));

	// Saved items stay hidden once unpublished or deleted.
	return rows.flatMap(({ bookmark, slug, title, status, publishedAt }) =>
		title !== null && canViewItemDetail({ status, publishedAt }, null)
			? [
					{
						bookmark,
						itemType: bookmark.itemType,
						item: { id: bookmark.itemId, slug, title, status }
					}
				]
			: []
	);
}

export async function getUserNotificationPreferences(
	userId: string
): Promise<NotificationPreferencesRow> {
	const [existing] = await db
		.select()
		.from(notificationPreferences)
		.where(eq(notificationPreferences.userId, userId))
		.limit(1);
	if (existing) return existing;

	// Two first reads at once both get here; the loser reads the winner's row.
	const [created] = await db
		.insert(notificationPreferences)
		.values({ userId })
		.onConflictDoNothing()
		.returning();
	if (created) return created;
	const [raced] = await db
		.select()
		.from(notificationPreferences)
		.where(eq(notificationPreferences.userId, userId))
		.limit(1);
	if (!raced) throw new Error('Unable to create notification preferences');
	return raced;
}

export async function updateUserNotificationPreferences(
	userId: string,
	input: Partial<NotificationPreferencesInsert>
) {
	await getUserNotificationPreferences(userId);
	const [updated] = await db
		.update(notificationPreferences)
		.set({ ...input, updatedAt: new Date() })
		.where(eq(notificationPreferences.userId, userId))
		.returning();
	if (!updated) throw new Error('Unable to update notification preferences');
	return updated;
}

/** Whether the member wants in-app notices about their organizations (on unless turned off). */
export async function wantsOrganizationActivity(userId: string): Promise<boolean> {
	const [row] = await db
		.select({ inApp: notificationPreferences.inAppOrgActivity })
		.from(notificationPreferences)
		.where(eq(notificationPreferences.userId, userId))
		.limit(1);
	return row?.inApp !== false;
}

export async function createNotification(input: {
	userId: string;
	type: string;
	title: string;
	message?: string | null;
	link?: string | null;
}) {
	const [created] = await db
		.insert(notifications)
		.values({
			userId: input.userId,
			type: input.type,
			title: input.title,
			message: input.message ?? null,
			link: input.link ?? null
		})
		.returning();
	return created ?? null;
}

export async function getUserNotifications(userId: string, limit = 50) {
	return db
		.select()
		.from(notifications)
		.where(eq(notifications.userId, userId))
		.orderBy(desc(notifications.createdAt))
		.limit(limit);
}

export async function getUnreadNotificationCount(userId: string) {
	const [result] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(notifications)
		.where(and(eq(notifications.userId, userId), eq(notifications.read, false)));

	return result?.count ?? 0;
}

export async function markNotificationRead(userId: string, notificationId: string) {
	const [updated] = await db
		.update(notifications)
		.set({ read: true, readAt: new Date() })
		.where(and(eq(notifications.userId, userId), eq(notifications.id, notificationId)))
		.returning();
	return updated ?? null;
}

export async function markAllNotificationsRead(userId: string) {
	await db
		.update(notifications)
		.set({ read: true, readAt: new Date() })
		.where(and(eq(notifications.userId, userId), eq(notifications.read, false)));
}

async function getOrCreatePersonalCalendarFeedRecord(userId: string) {
	const [existing] = await db
		.select()
		.from(personalCalendarFeeds)
		.where(eq(personalCalendarFeeds.userId, userId))
		.limit(1);
	if (existing) return existing;

	const [created] = await db
		.insert(personalCalendarFeeds)
		.values({ userId, token: makeCalendarToken() })
		.onConflictDoNothing({ target: personalCalendarFeeds.userId })
		.returning();
	if (created) return created;
	const [raced] = await db
		.select()
		.from(personalCalendarFeeds)
		.where(eq(personalCalendarFeeds.userId, userId))
		.limit(1);
	if (!raced) throw new Error('Unable to create personal calendar feed');
	return raced;
}

export async function getPersonalCalendarFeed(userId: string) {
	return getOrCreatePersonalCalendarFeedRecord(userId);
}

export async function rotatePersonalCalendarToken(userId: string) {
	await getOrCreatePersonalCalendarFeedRecord(userId);
	const [updated] = await db
		.update(personalCalendarFeeds)
		.set({
			token: makeCalendarToken(),
			rotatedAt: new Date()
		})
		.where(eq(personalCalendarFeeds.userId, userId))
		.returning();
	if (!updated) throw new Error('Unable to rotate personal calendar token');
	return updated;
}

export async function getPersonalCalendarFeedByToken(token: string) {
	const [feed] = await db
		.select()
		.from(personalCalendarFeeds)
		.where(eq(personalCalendarFeeds.token, token))
		.limit(1);
	return feed ?? null;
}

export async function getPersonalCalendarFeedEvents(userId: string) {
	const followedOrganizations = db
		.select({ id: orgFollows.organizationId })
		.from(orgFollows)
		.where(eq(orgFollows.userId, userId));
	const savedEvents = db
		.select({ id: bookmarks.itemId })
		.from(bookmarks)
		.where(and(eq(bookmarks.userId, userId), eq(bookmarks.itemType, 'event')));

	const rows = await db
		.select({
			event: events,
			orgName: organizations.name
		})
		.from(events)
		.leftJoin(organizations, eq(events.organizationId, organizations.id))
		.where(
			and(
				eq(events.status, 'published'),
				or(
					// Following an organization must not reveal its unlisted events; a saved event was opened by link.
					and(
						inArray(events.organizationId, followedOrganizations),
						sql`${events.unlisted} is not true`
					),
					inArray(events.id, savedEvents)
				)
			)
		)
		.orderBy(events.startDate);

	return rows.map((row) => ({
		id: row.event.id,
		slug: row.event.slug,
		title: row.event.title,
		description: row.event.description,
		location: row.event.location,
		startDate: row.event.startDate,
		endDate: row.event.endDate,
		isAllDay: row.event.isAllDay,
		organizationName: row.orgName ?? undefined
	}));
}

export async function getAccountQuickCounts(userId: string) {
	const [saved, followCount, unreadCount] = await Promise.all([
		// Count what the saved page lists: it leaves out items since unpublished or deleted.
		getUserBookmarks(userId),
		db
			.select({ count: sql<number>`count(*)::int` })
			.from(orgFollows)
			.where(eq(orgFollows.userId, userId)),
		db
			.select({ count: sql<number>`count(*)::int` })
			.from(notifications)
			.where(and(eq(notifications.userId, userId), eq(notifications.read, false)))
	]);

	return {
		bookmarks: saved.length,
		follows: followCount[0]?.count ?? 0,
		unreadNotifications: unreadCount[0]?.count ?? 0
	};
}
