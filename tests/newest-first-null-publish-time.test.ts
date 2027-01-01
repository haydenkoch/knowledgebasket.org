import { inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

// Postgres puts empty values first when sorting newest-first. A published
// listing with no publish time (older migrated rows have none) therefore led
// the jobs and toolbox lists for good, ahead of everything published since.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'a published listing with no publish time does not lead the newest-first lists',
	async () => {
		const { db } = await import('$lib/server/db');
		const { jobs, toolboxResources } = await import('$lib/server/db/schema');
		const { getPublishedJobs } = await import('$lib/server/jobs');
		const { getPublishedResources } = await import('$lib/server/toolbox');
		const marker = crypto.randomUUID();
		const old = new Date('2020-01-01T00:00:00.000Z');
		const rows = [
			{
				title: `Undated ${marker}`,
				slug: `undated-${marker}`,
				status: 'published',
				createdAt: old
			},
			{
				title: `Fresh ${marker}`,
				slug: `fresh-${marker}`,
				status: 'published',
				publishedAt: new Date()
			}
		];
		const jobIds = (await db.insert(jobs).values(rows).returning({ id: jobs.id })).map(
			(row) => row.id
		);
		const resourceIds = (
			await db
				.insert(toolboxResources)
				.values(rows.map((row) => ({ ...row, resourceType: 'guide' })))
				.returning({ id: toolboxResources.id })
		).map((row) => row.id);
		try {
			// Open-until-filled keeps the undated job from expiring out of the list.
			const { eq } = await import('drizzle-orm');
			await db.update(jobs).set({ openUntilFilled: true }).where(eq(jobs.id, jobIds[0]));
			const jobTitles = (await getPublishedJobs(jobIds)).map((job) => job.title);
			expect(jobTitles).toEqual([`Fresh ${marker}`, `Undated ${marker}`]);
			const resourceTitles = (await getPublishedResources(resourceIds)).map((item) => item.title);
			expect(resourceTitles).toEqual([`Fresh ${marker}`, `Undated ${marker}`]);
			// Homepage sections sort the same way with a limit, so the undated row
			// used to take the single newest slot.
			const { queryJobsForHomepage } = await import('$lib/server/jobs');
			const { queryResourcesForHomepage } = await import('$lib/server/toolbox');
			const newest = { limit: 1, sortBy: 'publishedAt', sortDir: 'desc' as const };
			const [topJob] = await queryJobsForHomepage({ ...newest, searchQuery: marker });
			expect(topJob?.title).toBe(`Fresh ${marker}`);
			const [topResource] = await queryResourcesForHomepage({ ...newest, searchQuery: marker });
			expect(topResource?.title).toBe(`Fresh ${marker}`);
		} finally {
			await db.delete(jobs).where(inArray(jobs.id, jobIds));
			await db.delete(toolboxResources).where(inArray(toolboxResources.id, resourceIds));
		}
	}
);
