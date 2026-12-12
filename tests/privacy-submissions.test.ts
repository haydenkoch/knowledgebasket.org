import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'counts all submissions while returning only the eight latest across sections',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, jobs, user } = await import('$lib/server/db/schema');
		const { getPrivacyDashboard } = await import('$lib/server/privacy');
		const { eq } = await import('drizzle-orm');
		const id = crypto.randomUUID();
		const submission = (i: number) => ({
			submittedById: id,
			slug: crypto.randomUUID(),
			title: String(i),
			createdAt: new Date(2025, 0, i)
		});
		await db.insert(user).values({ id, name: 'Contributor', email: id + '@example.test' });
		try {
			await db
				.insert(jobs)
				.values(
					Array.from({ length: 12 }, (_, i) => ({ ...submission(i + 1), employerName: 'Workshop' }))
				);
			await db.insert(events).values(submission(13));
			const { submissionCounts, submissions } = await getPrivacyDashboard(id);
			expect(submissionCounts).toEqual({
				events: 1,
				jobs: 12,
				funding: 0,
				redPages: 0,
				toolbox: 0
			});
			expect(submissions.map((r) => r.title)).toEqual(['13', '12', '11', '10', '9', '8', '7', '6']);
		} finally {
			await db.delete(jobs).where(eq(jobs.submittedById, id));
			await db.delete(events).where(eq(events.submittedById, id));
			await db.delete(user).where(eq(user.id, id));
		}
	}
);
