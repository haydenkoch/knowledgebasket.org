import { eq, inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

const DAY = 24 * 60 * 60 * 1000;

it.runIf(Boolean(process.env.DATABASE_URL))(
	'an imported job closes 60 days after it was posted, not after it was imported',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources, importBatches, importedCandidates, canonicalRecords, jobs, user } =
			await import('$lib/server/db/schema');
		const { approveCandidate } = await import('$lib/server/import-candidates');
		const { sweepExpiredListings } = await import('$lib/server/content-expiry');
		const id = crypto.randomUUID();
		const now = Date.now();
		const jobIds: string[] = [];
		await db.insert(user).values({ id, name: 'Reviewer', email: id + '@example.test' });
		try {
			await db.insert(sources).values({
				id,
				name: id,
				slug: id,
				coils: ['jobs'],
				sourceUrl: 'https://example.test/' + id
			});
			await db.insert(importBatches).values({ id, sourceId: id });

			const publish = async (key: string, dates: Record<string, string | null>) => {
				const [candidate] = await db
					.insert(importedCandidates)
					.values({
						sourceId: id,
						batchId: id,
						coil: 'jobs',
						rawData: {},
						sourceItemId: key,
						contentFingerprint: key + id,
						normalizedData: {
							coil: 'jobs',
							title: `${key} ${id}`,
							url: `https://example.test/${id}/${key}`,
							organization_name: 'Example Tribe',
							location_city: 'Bishop',
							location_state: 'CA',
							tags: [],
							...dates
						}
					})
					.returning();
				const approved = await approveCandidate(candidate.id, id);
				const [canonical] = await db
					.select()
					.from(canonicalRecords)
					.where(eq(canonicalRecords.id, approved!.matchedCanonicalId!));
				jobIds.push(canonical.publishedRecordId);
				const [job] = await db.select().from(jobs).where(eq(jobs.id, canonical.publishedRecordId));
				return job;
			};
			const iso = (days: number) => new Date(now + days * DAY).toISOString();

			const posted = await publish('posted', { posted_date: iso(-40), closing_date: null });
			expect(posted.publishedAt?.toISOString()).toBe(iso(-40));
			expect(posted).toMatchObject({ employerName: 'Example Tribe', location: 'Bishop, CA' });

			// No date, or one that has not come yet, counts from the import as before.
			const unknown = await publish('unknown', { posted_date: null, closing_date: null });
			const future = await publish('future', { posted_date: iso(5), closing_date: null });
			for (const job of [unknown, future])
				expect(Math.abs(job.publishedAt!.getTime() - now)).toBeLessThan(DAY);

			// A real closing date decides, however long ago the job was posted.
			const deadline = await publish('deadline', { posted_date: iso(-90), closing_date: iso(30) });
			expect(deadline.status).toBe('published');

			await expect(publish('stale', { posted_date: iso(-61), closing_date: null })).rejects.toThrow(
				'posted more than 60 days ago'
			);

			class Undo extends Error {}
			await db
				.transaction(async (tx) => {
					const { jobs: closed } = await sweepExpiredListings({
						now: new Date(now + 21 * DAY),
						database: tx
					});
					expect(closed).toContain(posted.id);
					for (const job of [unknown, future, deadline]) expect(closed).not.toContain(job.id);
					throw new Undo();
				})
				.catch((error) => {
					if (!(error instanceof Undo)) throw error;
				});
		} finally {
			if (jobIds.length) {
				await db
					.delete(canonicalRecords)
					.where(inArray(canonicalRecords.publishedRecordId, jobIds));
				await db.delete(jobs).where(inArray(jobs.id, jobIds));
			}
			await db.delete(sources).where(eq(sources.id, id));
			await db.delete(user).where(eq(user.id, id));
		}
	}
);
