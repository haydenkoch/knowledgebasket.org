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
			await db.insert(jobs).values(
				Array.from({ length: 12 }, (_, i) => ({
					...submission(i + 1),
					employerName: 'Workshop',
					// Its deadline has passed, so it is no longer on the site.
					...(i === 11
						? { status: 'published' as const, applicationDeadline: new Date(2025, 1) }
						: {})
				}))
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
			expect(submissions[1].status).toBe('closed');
		} finally {
			await db.delete(jobs).where(eq(jobs.submittedById, id));
			await db.delete(events).where(eq(events.submittedById, id));
			await db.delete(user).where(eq(user.id, id));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'leaves staff notes and reviewer identity out of the data export',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, user } = await import('$lib/server/db/schema');
		const { exportUserPrivacyBundle } = await import('$lib/server/privacy');
		const { eq } = await import('drizzle-orm');
		const id = crypto.randomUUID();
		const reviewerId = crypto.randomUUID();
		await db.insert(user).values([
			{ id, name: 'Contributor', email: id + '@example.test' },
			{ id: reviewerId, name: 'Reviewer', email: reviewerId + '@example.test' }
		]);
		try {
			await db.insert(events).values({
				submittedById: id,
				reviewedById: reviewerId,
				adminNotes: 'Staff only: called the host',
				slug: crypto.randomUUID(),
				title: 'Gathering'
			});
			const bundle = await exportUserPrivacyBundle(id);
			expect(bundle.submissions.events).toHaveLength(1);
			expect(bundle.submissions.events[0]).toMatchObject({ title: 'Gathering' });
			expect(bundle.submissions.events[0]).not.toHaveProperty('adminNotes');
			expect(bundle.submissions.events[0]).not.toHaveProperty('reviewedById');
		} finally {
			await db.delete(events).where(eq(events.submittedById, id));
			await db.delete(user).where(eq(user.id, id));
			await db.delete(user).where(eq(user.id, reviewerId));
		}
	}
);
