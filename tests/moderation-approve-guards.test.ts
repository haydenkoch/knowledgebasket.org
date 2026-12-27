import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'a work queue approval leaves an already rejected listing alone',
	async () => {
		const { db } = await import('$lib/server/db');
		const schema = await import('$lib/server/db/schema');
		const { approveEvent } = await import('$lib/server/events');
		const { approveJob } = await import('$lib/server/jobs');
		const { approveFunding } = await import('$lib/server/funding');
		const { approveBusiness } = await import('$lib/server/red-pages');
		const { approveResource } = await import('$lib/server/toolbox');
		const { eq } = await import('drizzle-orm');
		const id = crypto.randomUUID();
		const listing = { slug: id, status: 'rejected', rejectedAt: new Date() };
		await db.insert(schema.user).values({ id, name: 'Reviewer', email: id + '@example.test' });
		try {
			const [event] = await db
				.insert(schema.events)
				.values({ ...listing, title: 'Rejected event' })
				.returning();
			const [job] = await db
				.insert(schema.jobs)
				.values({ ...listing, title: 'Rejected job' })
				.returning();
			const [grant] = await db
				.insert(schema.funding)
				.values({ ...listing, title: 'Rejected grant' })
				.returning();
			const [business] = await db
				.insert(schema.redPagesBusinesses)
				.values({ ...listing, name: 'Rejected business' })
				.returning();
			const [resource] = await db
				.insert(schema.toolboxResources)
				.values({ ...listing, title: 'Rejected resource', resourceType: 'guide' })
				.returning();

			expect(await approveEvent(event.id, id, true)).toBeNull();
			expect(await approveJob(job.id, id, true)).toBeNull();
			expect(await approveFunding(grant.id, id, true)).toBeNull();
			expect(await approveBusiness(business.id, id, true)).toBeNull();
			expect(await approveResource(resource.id, id, true)).toBeNull();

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
					.where(eq(schema.toolboxResources.id, resource.id))
			]);
			expect(statuses.map(([row]) => row?.s)).toEqual(Array(5).fill('rejected'));
		} finally {
			await db.delete(schema.events).where(eq(schema.events.slug, id));
			await db.delete(schema.jobs).where(eq(schema.jobs.slug, id));
			await db.delete(schema.funding).where(eq(schema.funding.slug, id));
			await db.delete(schema.redPagesBusinesses).where(eq(schema.redPagesBusinesses.slug, id));
			await db.delete(schema.toolboxResources).where(eq(schema.toolboxResources.slug, id));
			await db.delete(schema.user).where(eq(schema.user.id, id));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'a work queue approve of an import item someone already rejected publishes nothing',
	async () => {
		const { db } = await import('$lib/server/db');
		const schema = await import('$lib/server/db/schema');
		const { approveCandidate } = await import('$lib/server/import-candidates');
		const { _createInboxActions } = await import('$lib/server/admin-work-queue');
		const { eq } = await import('drizzle-orm');
		const id = crypto.randomUUID();
		const title = 'Rejected import ' + id;
		await db.insert(schema.user).values({ id, name: 'Reviewer', email: id + '@example.test' });
		await db.insert(schema.sources).values({
			id,
			name: id,
			slug: id,
			coils: ['events'],
			sourceUrl: 'https://example.test/' + id
		});
		await db.insert(schema.importBatches).values({ id, sourceId: id });
		try {
			const [candidate] = await db
				.insert(schema.importedCandidates)
				.values({
					sourceId: id,
					batchId: id,
					coil: 'events',
					status: 'rejected',
					dedupeResult: 'new',
					normalizedData: { title, start_date: '2027-03-01T18:00:00.000Z' },
					rawData: {}
				})
				.returning();

			expect(await approveCandidate(candidate.id, id)).toBeNull();

			// The same through the work queue action, with the real service.
			const form = new FormData();
			form.set('kind', 'source_candidates');
			form.set('id', candidate.id);
			form.set('decision', 'approve');
			const result = await _createInboxActions().review({
				request: new Request('http://kb.test/admin?/review', { method: 'POST', body: form }),
				locals: { user: { id } }
			} as never);
			expect(result).toMatchObject({ status: 409 });

			const [after] = await db
				.select({ status: schema.importedCandidates.status })
				.from(schema.importedCandidates)
				.where(eq(schema.importedCandidates.id, candidate.id));
			expect(after.status).toBe('rejected');
			expect(await db.select().from(schema.events).where(eq(schema.events.title, title))).toEqual(
				[]
			);
		} finally {
			await db.delete(schema.importedCandidates).where(eq(schema.importedCandidates.sourceId, id));
			await db.delete(schema.importBatches).where(eq(schema.importBatches.id, id));
			await db.delete(schema.sources).where(eq(schema.sources.id, id));
			await db.delete(schema.user).where(eq(schema.user.id, id));
		}
	}
);
