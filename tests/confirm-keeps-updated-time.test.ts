import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

// Each import run notes which listings are still live at their source. That
// note also bumped "last updated", so after every run the staff "recently
// updated" sort was led by listings nobody had touched.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'confirming a listing is still live does not change its last-updated time',
	async () => {
		const { db } = await import('$lib/server/db');
		const { jobs, funding } = await import('$lib/server/db/schema');
		const { markListingsConfirmed } = await import('$lib/server/content-expiry');
		const marker = crypto.randomUUID();
		const updatedAt = new Date('2026-03-01T12:00:00.000Z');
		const row = { title: marker, slug: marker, status: 'published', updatedAt };
		const [job] = await db.insert(jobs).values(row).returning({ id: jobs.id });
		const [grant] = await db.insert(funding).values(row).returning({ id: funding.id });
		try {
			await markListingsConfirmed('jobs', [job.id]);
			await markListingsConfirmed('funding', [grant.id]);
			const [jobAfter] = await db.select().from(jobs).where(eq(jobs.id, job.id));
			const [grantAfter] = await db.select().from(funding).where(eq(funding.id, grant.id));
			expect(jobAfter.lastConfirmedAt).not.toBeNull();
			expect(jobAfter.updatedAt).toEqual(updatedAt);
			expect(grantAfter.lastConfirmedAt).not.toBeNull();
			expect(grantAfter.updatedAt).toEqual(updatedAt);
		} finally {
			await db.delete(jobs).where(eq(jobs.id, job.id));
			await db.delete(funding).where(eq(funding.id, grant.id));
		}
	}
);
