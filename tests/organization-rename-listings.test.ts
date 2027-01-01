import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'a renamed or merged organization shows its new name on listings that used the old one',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, jobs, organizations } = await import('$lib/server/db/schema');
		const { mergeOrganizations, updateOrganization } = await import('$lib/server/organizations');
		const { eq, inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [org, other] = await db
			.insert(organizations)
			.values([
				{ name: 'Old ' + marker, slug: 'old-' + marker },
				{ name: 'Other ' + marker, slug: 'other-' + marker }
			])
			.returning();
		const event = (key: string, hostOrg: string, organizationId: string | null) => ({
			title: key,
			slug: `${key}-${marker}`,
			hostOrg,
			organizationId
		});
		await db
			.insert(events)
			.values([
				event('same', org.name, org.id),
				event('own-words', 'Old, with friends', org.id),
				event('not-linked', org.name, null)
			]);
		await db.insert(jobs).values({
			title: 'Job',
			slug: 'job-' + marker,
			employerName: org.name,
			organizationId: org.id
		});
		const hosts = async () =>
			Object.fromEntries(
				(
					await db
						.select({ title: events.title, host: events.hostOrg })
						.from(events)
						.where(
							inArray(
								events.slug,
								['same', 'own-words', 'not-linked'].map((key) => `${key}-${marker}`)
							)
						)
				).map(({ title, host }) => [title, host])
			);
		const employer = async () =>
			(
				await db
					.select()
					.from(jobs)
					.where(eq(jobs.slug, 'job-' + marker))
			)[0].employerName;
		const revision = async () =>
			(
				await db
					.select()
					.from(events)
					.where(eq(events.slug, 'same-' + marker))
			)[0].updatedAt.getTime();
		try {
			const opened = await revision();
			// The organization's own members rename the organization only.
			await updateOrganization(org.id, { name: 'Old ' + marker, region: 'Sierra' });
			const stale = new Date(0);
			expect(
				await updateOrganization(org.id, { name: 'Lost' }, stale, { nameOnListings: true })
			).toBeNull();
			expect((await hosts()).same).toBe(org.name);

			const saved = await updateOrganization(org.id, { name: 'New ' + marker }, undefined, {
				nameOnListings: true
			});
			expect(saved?.listingsRenamed).toBe(2);
			expect(await hosts()).toEqual({
				same: 'New ' + marker,
				'own-words': 'Old, with friends',
				'not-linked': org.name
			});
			expect(await employer()).toBe('New ' + marker);
			// An editor opened before the rename must not put the old name back.
			expect(await revision()).toBeGreaterThan(opened);

			await mergeOrganizations(other.id, [org.id]);
			expect((await hosts()).same).toBe(other.name);
			expect((await hosts())['own-words']).toBe('Old, with friends');
			expect(await employer()).toBe(other.name);
		} finally {
			await db.delete(events).where(
				inArray(
					events.slug,
					['same', 'own-words', 'not-linked'].map((key) => `${key}-${marker}`)
				)
			);
			await db.delete(jobs).where(eq(jobs.slug, 'job-' + marker));
			await db.delete(organizations).where(inArray(organizations.id, [org.id, other.id]));
		}
	}
);
