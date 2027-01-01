import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

// The privacy page offers "a complete JSON copy of your account data". The
// export had the account and submissions but none of what the member saved,
// followed, joined or was notified about.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'the privacy export includes saved items, follows, memberships, interests and notifications',
	async () => {
		const { db } = await import('$lib/server/db');
		const schema = await import('$lib/server/db/schema');
		const { exportUserPrivacyBundle } = await import('$lib/server/privacy');
		const marker = crypto.randomUUID();
		const userId = crypto.randomUUID();
		await db
			.insert(schema.user)
			.values({ id: userId, name: 'Member', email: userId + '@example.test' });
		const [org] = await db
			.insert(schema.organizations)
			.values({ name: 'Org ' + marker, slug: 'org-' + marker })
			.returning({ id: schema.organizations.id });
		const [job] = await db
			.insert(schema.jobs)
			.values({ title: 'Job ' + marker, slug: 'job-' + marker })
			.returning({ id: schema.jobs.id });
		try {
			await db.insert(schema.bookmarks).values({ userId, itemType: 'job', itemId: job.id });
			await db.insert(schema.orgFollows).values({ userId, organizationId: org.id });
			await db.insert(schema.jobInterests).values({ userId, jobId: job.id });
			await db.insert(schema.userOrgMemberships).values({ userId, organizationId: org.id });
			await db.insert(schema.notifications).values({ userId, type: 'system', title: 'Hello' });
			await db.insert(schema.notificationPreferences).values({ userId, emailNewsletter: false });

			const bundle = (await exportUserPrivacyBundle(userId)) as Record<string, unknown>;
			expect(bundle.savedItems).toMatchObject([{ itemType: 'job', itemId: job.id }]);
			expect(bundle.followedOrganizations).toMatchObject([{ organizationId: org.id }]);
			expect(bundle.jobInterests).toMatchObject([{ jobId: job.id }]);
			expect(bundle.organizationMemberships).toMatchObject([
				{ organizationId: org.id, role: 'editor' }
			]);
			expect(bundle.notifications).toMatchObject([{ title: 'Hello' }]);
			expect(bundle.notificationPreferences).toMatchObject({ emailNewsletter: false });
		} finally {
			await db.delete(schema.user).where(eq(schema.user.id, userId));
			await db.delete(schema.jobs).where(eq(schema.jobs.id, job.id));
			await db.delete(schema.organizations).where(eq(schema.organizations.id, org.id));
		}
	}
);
