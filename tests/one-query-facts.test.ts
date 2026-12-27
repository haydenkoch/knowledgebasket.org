import { eq, inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

// Each of these reads several facts in one query, so the filters must stay apart.
const withDatabase = it.runIf(Boolean(process.env.DATABASE_URL));

async function addUsers(rows: { role?: string; banned?: boolean }[]) {
	const { db } = await import('$lib/server/db');
	const { user } = await import('$lib/server/db/auth.schema');
	const tag = 'facts-' + crypto.randomUUID().slice(0, 8);
	const ids = rows.map((_, i) => `${tag}-${i}`);
	await db
		.insert(user)
		.values(
			rows.map((row, i) => ({ id: ids[i], name: tag, email: ids[i] + '@example.com', ...row }))
		);
	return { tag, ids, remove: () => db.delete(user).where(inArray(user.id, ids)) };
}

withDatabase(
	'counts the people found, and the admins and disabled accounts among them',
	async () => {
		const { listAdminManagedUsers } = await import('$lib/server/admin-users');
		const { tag, remove } = await addUsers([{ role: 'admin' }, { banned: true }, {}, {}]);
		try {
			expect(await listAdminManagedUsers({ search: tag })).toMatchObject({
				total: 4,
				adminCount: 1,
				bannedCount: 1
			});
			expect(await listAdminManagedUsers({ search: tag + '-none' })).toMatchObject({
				total: 0,
				adminCount: 0,
				bannedCount: 0
			});
		} finally {
			await remove();
		}
	}
);

withDatabase('a job shows how many are interested, and whether you are', async () => {
	const { db } = await import('$lib/server/db');
	const { jobs, jobInterests } = await import('$lib/server/db/schema');
	const { getJobBySlug } = await import('$lib/server/jobs');
	const { tag, ids, remove } = await addUsers([{}, {}, {}]);
	const [job] = await db.insert(jobs).values({ title: tag, slug: tag }).returning();
	const seenBy = async (userId?: string) => {
		const seen = await getJobBySlug(tag, userId);
		return [seen?.interestCount, seen?.userInterested];
	};
	try {
		expect(await seenBy(ids[0])).toEqual([0, false]);
		await db
			.insert(jobInterests)
			.values(ids.slice(0, 2).map((userId) => ({ jobId: job.id, userId })));
		expect(await seenBy(ids[0])).toEqual([2, true]);
		expect(await seenBy(ids[2])).toEqual([2, false]);
		expect(await seenBy()).toEqual([2, false]);
	} finally {
		await db.delete(jobs).where(eq(jobs.id, job.id));
		await remove();
	}
});

withDatabase('the site logo and favicon are never mixed up', async () => {
	const { db } = await import('$lib/server/db');
	const { siteSettings } = await import('$lib/server/db/schema');
	const { BRAND_FAVICON_KEY, BRAND_LOGO_KEY, getBrandImages, setSetting } =
		await import('$lib/server/settings');
	const keys = inArray(siteSettings.key, [BRAND_LOGO_KEY, BRAND_FAVICON_KEY]);
	const before = await db.select().from(siteSettings).where(keys);
	try {
		await db.delete(siteSettings).where(keys);
		expect(await getBrandImages()).toEqual({ logoUrl: null, faviconUrl: null });
		await setSetting(BRAND_FAVICON_KEY, '/favicon.png');
		expect(await getBrandImages()).toEqual({ logoUrl: null, faviconUrl: '/favicon.png' });
		await setSetting(BRAND_LOGO_KEY, '/logo.png');
		expect(await getBrandImages()).toEqual({ logoUrl: '/logo.png', faviconUrl: '/favicon.png' });
	} finally {
		await db.delete(siteSettings).where(keys);
		if (before.length) await db.insert(siteSettings).values(before);
	}
});
