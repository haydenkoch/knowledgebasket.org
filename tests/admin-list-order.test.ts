import { expect, it } from 'vitest';

// Rows that tie on the sort column (same bulk update time, no deadline, same
// name) came back in whatever order the database chose for each page, so a
// staff list could show one row on two pages and never show another.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'pages staff jobs, funding, red pages and toolbox lists with tied sort values without repeats or gaps',
	async () => {
		const { db } = await import('../src/lib/server/db');
		const { funding, jobs, redPagesBusinesses, toolboxResources } =
			await import('../src/lib/server/db/schema');
		const { getJobsForAdmin } = await import('../src/lib/server/jobs');
		const { getFundingForAdmin } = await import('../src/lib/server/funding');
		const { getBusinessesForAdmin } = await import('../src/lib/server/red-pages');
		const { getResourcesForAdmin } = await import('../src/lib/server/toolbox');
		const { inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const updatedAt = new Date('2027-01-01T00:00:00.000Z');
		const four = <T>(row: () => T) => Array.from({ length: 4 }, row);
		const titled = () => ({
			title: `Order ${marker}`,
			slug: crypto.randomUUID(),
			status: 'draft',
			updatedAt
		});
		const ids = {
			jobs: (await db.insert(jobs).values(four(titled)).returning({ id: jobs.id })).map(
				(r) => r.id
			),
			funding: (await db.insert(funding).values(four(titled)).returning({ id: funding.id })).map(
				(r) => r.id
			),
			redPages: (
				await db
					.insert(redPagesBusinesses)
					.values(
						four(() => ({
							name: `Order ${marker}`,
							slug: crypto.randomUUID(),
							status: 'draft',
							updatedAt
						}))
					)
					.returning({ id: redPagesBusinesses.id })
			).map((r) => r.id),
			toolbox: (
				await db
					.insert(toolboxResources)
					.values(four(() => ({ ...titled(), resourceType: 'guide' })))
					.returning({ id: toolboxResources.id })
			).map((r) => r.id)
		};
		type List = (opts: {
			search: string;
			page: number;
			limit: number;
			order: 'asc' | 'desc';
		}) => Promise<{ items: Array<{ id: string }> }>;
		const read = async (list: List, order: 'asc' | 'desc') => {
			const seen: string[] = [];
			for (let page = 1; page <= 4; page++) {
				const result = await list({ search: marker, page, limit: 1, order });
				seen.push(...result.items.map((item) => item.id));
			}
			return seen;
		};
		try {
			for (const [list, expected] of [
				[getJobsForAdmin, ids.jobs],
				[getFundingForAdmin, ids.funding],
				[getBusinessesForAdmin, ids.redPages],
				[getResourcesForAdmin, ids.toolbox]
			] as Array<[List, string[]]>) {
				const asc = await read(list, 'asc');
				expect([...asc].sort()).toEqual([...expected].sort());
				expect(await read(list, 'desc')).toEqual([...asc].reverse());
			}
		} finally {
			await db.delete(jobs).where(inArray(jobs.id, ids.jobs));
			await db.delete(funding).where(inArray(funding.id, ids.funding));
			await db.delete(redPagesBusinesses).where(inArray(redPagesBusinesses.id, ids.redPages));
			await db.delete(toolboxResources).where(inArray(toolboxResources.id, ids.toolbox));
		}
	}
);
