import { inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

// A homepage section's keyword was dropped into a LIKE pattern as typed, so
// "_" matched any character and "%" matched anything: a section for "A_B"
// also showed "AxB".
it.runIf(Boolean(process.env.DATABASE_URL))(
	'a homepage section keyword matches only the text that was typed',
	async () => {
		const { db } = await import('$lib/server/db');
		const { jobs, toolboxResources } = await import('$lib/server/db/schema');
		const { queryJobsForHomepage } = await import('$lib/server/jobs');
		const { queryResourcesForHomepage } = await import('$lib/server/toolbox');
		const marker = crypto.randomUUID();
		const rows = ['A_B', 'AxB'].map((name) => ({
			title: `${name} ${marker}`,
			slug: `${name.toLowerCase()}-${marker}`,
			status: 'published',
			publishedAt: new Date(),
			openUntilFilled: true
		}));
		const jobIds = (await db.insert(jobs).values(rows).returning({ id: jobs.id })).map(
			(row) => row.id
		);
		const resourceIds = (
			await db
				.insert(toolboxResources)
				.values(
					rows.map(({ openUntilFilled: _unused, ...row }) => ({ ...row, resourceType: 'guide' }))
				)
				.returning({ id: toolboxResources.id })
		).map((row) => row.id);
		const search = {
			limit: 10,
			sortBy: 'title',
			sortDir: 'asc' as const,
			searchQuery: `A_B ${marker}`
		};
		try {
			expect((await queryJobsForHomepage(search)).map((job) => job.title)).toEqual([
				`A_B ${marker}`
			]);
			expect((await queryResourcesForHomepage(search)).map((item) => item.title)).toEqual([
				`A_B ${marker}`
			]);
		} finally {
			await db.delete(jobs).where(inArray(jobs.id, jobIds));
			await db.delete(toolboxResources).where(inArray(toolboxResources.id, resourceIds));
		}
	}
);
