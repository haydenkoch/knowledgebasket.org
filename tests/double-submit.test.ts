import { expect, it } from 'vitest';

// A double tap sends the same request twice. Both read "not there yet", both
// insert, and the second used to fail on the unique constraint with a 500.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'following, saving or marking interest twice at once does not error',
	async () => {
		const { db } = await import('$lib/server/db');
		const { bookmarks, jobInterests, jobs, organizations, orgFollows, user } =
			await import('$lib/server/db/schema');
		const { followOrganization, toggleBookmark } = await import('$lib/server/personalization');
		const { toggleJobInterest } = await import('$lib/server/jobs');
		const { eq } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const userId = crypto.randomUUID();
		await db.insert(user).values({ id: userId, name: 'Member', email: userId + '@example.test' });
		const [org] = await db
			.insert(organizations)
			.values({ name: 'Org ' + marker, slug: 'org-' + marker })
			.returning({ id: organizations.id });
		const [job] = await db
			.insert(jobs)
			.values({ title: 'Job ' + marker, slug: 'job-' + marker })
			.returning({ id: jobs.id });
		try {
			for (let attempt = 0; attempt < 3; attempt += 1) {
				await db.delete(orgFollows).where(eq(orgFollows.userId, userId));
				await db.delete(bookmarks).where(eq(bookmarks.userId, userId));
				await db.delete(jobInterests).where(eq(jobInterests.userId, userId));
				const twice = <T>(run: () => Promise<T>) => Promise.all([run(), run()]);
				await expect(twice(() => followOrganization(userId, org.id))).resolves.toBeDefined();
				await expect(twice(() => toggleBookmark(userId, 'job', job.id))).resolves.toBeDefined();
				await expect(twice(() => toggleJobInterest(job.id, userId))).resolves.toBeDefined();
				expect(
					await db.select().from(orgFollows).where(eq(orgFollows.userId, userId))
				).toHaveLength(1);
			}
		} finally {
			await db.delete(orgFollows).where(eq(orgFollows.userId, userId));
			await db.delete(bookmarks).where(eq(bookmarks.userId, userId));
			await db.delete(jobInterests).where(eq(jobInterests.userId, userId));
			await db.delete(jobs).where(eq(jobs.id, job.id));
			await db.delete(organizations).where(eq(organizations.id, org.id));
			await db.delete(user).where(eq(user.id, userId));
		}
	}
);
