import { expect, it } from 'vitest';

// "Closing soon" sorts by deadline. A rolling program keeps the cutoff of a
// round that already ended, so it used to take the first slot for good.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'a rolling program with a past round deadline does not lead the closing-soon list',
	async () => {
		const { db } = await import('$lib/server/db');
		const { funding } = await import('$lib/server/db/schema');
		const { queryFundingForHomepage, getPublishedFunding } = await import('$lib/server/funding');
		const { inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const day = 24 * 60 * 60 * 1000;
		const row = (title: string, deadline: Date, applicationStatus: string) => ({
			title: `${title} ${marker}`,
			slug: `${title.toLowerCase()}-${marker}`,
			status: 'published',
			publishedAt: new Date(),
			deadline,
			applicationStatus
		});
		const rows = await db
			.insert(funding)
			.values([
				row('Rolling', new Date(Date.now() - 200 * day), 'rolling'),
				row('Closing', new Date(Date.now() + 3 * day), 'open')
			])
			.returning({ id: funding.id });
		const ids = rows.map((r) => r.id);
		try {
			const [first] = await queryFundingForHomepage({
				limit: 1,
				sortBy: 'deadline',
				sortDir: 'asc',
				futureOnly: true,
				searchQuery: marker
			});
			expect(first?.title).toBe(`Closing ${marker}`);
			const listed = await getPublishedFunding(ids);
			expect(listed.map((item) => item.title)).toEqual([`Closing ${marker}`, `Rolling ${marker}`]);
		} finally {
			await db.delete(funding).where(inArray(funding.id, ids));
		}
	}
);
