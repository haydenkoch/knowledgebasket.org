import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'reject leaves published listings and approved imports alone',
	async () => {
		const { db } = await import('$lib/server/db');
		const schema = await import('$lib/server/db/schema');
		const { rejectEvent, bulkRejectEvents } = await import('$lib/server/events');
		const { rejectJob } = await import('$lib/server/jobs');
		const { rejectFunding } = await import('$lib/server/funding');
		const { rejectBusiness } = await import('$lib/server/red-pages');
		const { rejectResource } = await import('$lib/server/toolbox');
		const { rejectCandidate } = await import('$lib/server/import-candidates');
		const { eq } = await import('drizzle-orm');
		const id = crypto.randomUUID();
		const listing = { slug: id, status: 'published', publishedAt: new Date() };
		await db.insert(schema.user).values({ id, name: 'Reviewer', email: id + '@example.test' });
		try {
			const [event] = await db
				.insert(schema.events)
				.values({ ...listing, title: 'Published event' })
				.returning();
			const [job] = await db
				.insert(schema.jobs)
				.values({ ...listing, title: 'Published job' })
				.returning();
			const [grant] = await db
				.insert(schema.funding)
				.values({ ...listing, title: 'Published grant' })
				.returning();
			const [business] = await db
				.insert(schema.redPagesBusinesses)
				.values({ ...listing, name: 'Published business' })
				.returning();
			const [resource] = await db
				.insert(schema.toolboxResources)
				.values({ ...listing, title: 'Published resource', resourceType: 'guide' })
				.returning();
			await db
				.insert(schema.sources)
				.values({ id, name: id, slug: id, coils: ['events'], sourceUrl: 'https://example.test' });
			await db.insert(schema.importBatches).values({ id, sourceId: id });
			const [candidate] = await db
				.insert(schema.importedCandidates)
				.values({
					sourceId: id,
					batchId: id,
					coil: 'events',
					status: 'approved',
					normalizedData: {},
					rawData: {}
				})
				.returning();

			expect(await rejectEvent(event.id, id)).toBeNull();
			expect(await bulkRejectEvents([event.id], id)).toBe(0);
			expect(await rejectJob(job.id, id)).toBeNull();
			expect(await rejectFunding(grant.id, id)).toBeNull();
			expect(await rejectBusiness(business.id, id)).toBeNull();
			expect(await rejectResource(resource.id, id)).toBeNull();
			expect(await rejectCandidate(candidate.id, id)).toBeNull();

			const statuses = await Promise.all([
				db
					.select({ s: schema.events.status })
					.from(schema.events)
					.where(eq(schema.events.id, event.id)),
				db.select({ s: schema.jobs.status }).from(schema.jobs).where(eq(schema.jobs.id, job.id)),
				db
					.select({ s: schema.funding.status })
					.from(schema.funding)
					.where(eq(schema.funding.id, grant.id)),
				db
					.select({ s: schema.redPagesBusinesses.status })
					.from(schema.redPagesBusinesses)
					.where(eq(schema.redPagesBusinesses.id, business.id)),
				db
					.select({ s: schema.toolboxResources.status })
					.from(schema.toolboxResources)
					.where(eq(schema.toolboxResources.id, resource.id)),
				db
					.select({ s: schema.importedCandidates.status })
					.from(schema.importedCandidates)
					.where(eq(schema.importedCandidates.id, candidate.id))
			]);
			expect(statuses.map(([row]) => row?.s)).toEqual([
				'published',
				'published',
				'published',
				'published',
				'published',
				'approved'
			]);
		} finally {
			await db.delete(schema.sources).where(eq(schema.sources.id, id));
			await db.delete(schema.events).where(eq(schema.events.slug, id));
			await db.delete(schema.jobs).where(eq(schema.jobs.slug, id));
			await db.delete(schema.funding).where(eq(schema.funding.slug, id));
			await db.delete(schema.redPagesBusinesses).where(eq(schema.redPagesBusinesses.slug, id));
			await db.delete(schema.toolboxResources).where(eq(schema.toolboxResources.slug, id));
			await db.delete(schema.user).where(eq(schema.user.id, id));
		}
	}
);
