import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'the saved list shows public items of every kind, newest first, and the account page counts them',
	async () => {
		const { db } = await import('$lib/server/db');
		const { bookmarks, events, funding, jobs, redPagesBusinesses, toolboxResources, user } =
			await import('$lib/server/db/schema');
		const { getAccountQuickCounts, getUserBookmarks } = await import('$lib/server/personalization');
		const { eq, like } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const userId = crypto.randomUUID();
		const named = (title: string, status: string) => ({
			title,
			slug: `${title.toLowerCase().replaceAll(' ', '-')}-${marker}`,
			status,
			adminNotes: 'internal'
		});
		const longAgo = new Date('2020-01-01T12:00:00Z');
		await db.insert(user).values({ id: userId, name: 'Saver', email: userId + '@example.test' });
		try {
			const eventRows = await db
				.insert(events)
				.values([
					named('Live event', 'published'),
					named('Draft event', 'draft'),
					{ ...named('Cancelled event', 'cancelled'), publishedAt: longAgo },
					named('Cancelled draft', 'cancelled')
				])
				.returning({ id: events.id });
			// Still stored as published, but past its deadline: the site already shows it as closed.
			const expired = { ...named('Expired grant', 'published'), deadline: longAgo };
			const fundingRows = await db
				.insert(funding)
				.values([expired, named('Pending grant', 'pending')])
				.returning({ id: funding.id });
			const jobRows = await db
				.insert(jobs)
				.values({ ...named('Expired job', 'published'), applicationDeadline: longAgo })
				.returning({ id: jobs.id });
			const { title: name, ...business } = named('Live business', 'published');
			const businessRows = await db
				.insert(redPagesBusinesses)
				.values({ ...business, name })
				.returning({ id: redPagesBusinesses.id });
			const toolRows = await db
				.insert(toolboxResources)
				.values({ ...named('Live guide', 'published'), resourceType: 'guide', contentMode: 'link' })
				.returning({ id: toolboxResources.id });
			const saved: [string, { id: string }[]][] = [
				['event', eventRows],
				['funding', fundingRows],
				['job', jobRows],
				['redpage', businessRows],
				// The last one was deleted after it was saved: bookmarks have no foreign key to the item.
				['toolbox', [...toolRows, { id: crypto.randomUUID() }]]
			];
			await db
				.insert(bookmarks)
				.values(
					saved
						.flatMap(([itemType, rows]) => rows.map(({ id }) => ({ itemType, itemId: id })))
						.map((row, i) => ({ ...row, userId, createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)) }))
				);

			const [counts, list] = await Promise.all([
				getAccountQuickCounts(userId),
				getUserBookmarks(userId)
			]);
			expect(list.map(({ itemType, item }) => [itemType, item.title, item.status])).toEqual([
				['toolbox', 'Live guide', 'published'],
				['redpage', 'Live business', 'published'],
				['job', 'Expired job', 'closed'],
				['funding', 'Expired grant', 'closed'],
				['event', 'Cancelled event', 'cancelled'],
				['event', 'Live event', 'published']
			]);
			expect(list[0].item).toEqual({
				id: toolRows[0].id,
				slug: 'live-guide-' + marker,
				title: 'Live guide',
				status: 'published'
			});
			expect(counts.bookmarks).toBe(list.length);
		} finally {
			for (const table of [events, funding, jobs, redPagesBusinesses, toolboxResources])
				await db.delete(table).where(like(table.slug, '%' + marker));
			await db.delete(user).where(eq(user.id, userId));
		}
	}
);
