import { describe, expect, it } from 'vitest';

// Two people can have the same record open. The later save must not undo the earlier one.
describe.runIf(Boolean(process.env.DATABASE_URL))('records two people have open', () => {
	it.each(['Organization', 'Venue'] as const)('keeps the first save of one %s', async (noun) => {
		const { createOrganization, deleteOrganization, updateOrganization } =
			await import('$lib/server/organizations');
		const { createVenue, deleteVenue, updateVenue } = await import('$lib/server/venues');
		const [create, update, remove] =
			noun === 'Organization'
				? [createOrganization, updateOrganization, deleteOrganization]
				: [createVenue, updateVenue, deleteVenue];
		const opened = (await create({ name: 'Two editors ' + crypto.randomUUID() }))!;
		try {
			await new Promise((resolve) => setTimeout(resolve, 5));
			// The page keeps milliseconds only.
			const loadedAt = new Date(opened.updatedAt.toISOString());
			expect(await update(opened.id, { description: 'first' }, loadedAt)).toMatchObject({
				description: 'first'
			});
			expect(await update(opened.id, { description: 'second' }, loadedAt)).toBeNull();
			expect(await update(opened.id, { name: opened.name })).toMatchObject({
				description: 'first'
			});
		} finally {
			await remove(opened.id);
		}
	});

	it('keeps source settings another person saved, whatever a check changed meanwhile', async () => {
		const { createSource, getSourceById, updateSource } = await import('$lib/server/sources');
		const { settingsText } = await import('$lib/admin/source-settings');
		const { db } = await import('$lib/server/db');
		const { sources } = await import('$lib/server/db/schema');
		const { eq } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const { source } = await createSource({
			name: 'Two editors ' + marker,
			sourceUrl: `https://${marker}.example.org/feed`,
			tags: [{ tagKey: 'region', tagValue: 'sierra' }]
		});
		try {
			const opened = (await getSourceById(source.id))!;
			// What the page gets is the same data after a trip through the browser.
			const loadedSettings = settingsText(structuredClone(opened.source), opened.tags);
			await db
				.update(sources)
				.set({ lastCheckedAt: new Date(), healthStatus: 'healthy' })
				.where(eq(sources.id, source.id));
			expect(await updateSource(source.id, { stewardNotes: 'first', loadedSettings })).toBeTruthy();
			expect(await updateSource(source.id, { stewardNotes: 'second', loadedSettings })).toBeNull();
			expect((await getSourceById(source.id))!.source.stewardNotes).toBe('first');
		} finally {
			await db.delete(sources).where(eq(sources.id, source.id));
		}
	});

	it('lets only one of two saves of a setting at the same moment win', async () => {
		const { getSetting, replaceSetting } = await import('$lib/server/settings');
		const { db } = await import('$lib/server/db');
		const { siteSettings } = await import('$lib/server/db/schema');
		const { eq } = await import('drizzle-orm');
		const key = 'two-editors-' + crypto.randomUUID();
		const both = (previous: string | null, values: string[]) =>
			Promise.all(values.map((value) => replaceSetting(key, previous, value)));
		try {
			expect((await both(null, ['a', 'b'])).filter(Boolean)).toHaveLength(1);
			const first = await getSetting(key);
			expect((await both(first, ['c', 'd'])).filter(Boolean)).toHaveLength(1);
			expect(await replaceSetting(key, first, 'late')).toBe(false);
		} finally {
			await db.delete(siteSettings).where(eq(siteSettings.key, key));
		}
	});

	it('shows a homepage draft as saved only once it is live too', async () => {
		const homepage = await import('$lib/server/homepage');
		const { createDefaultHomepageConfig } = await import('$lib/data/homepage');
		const { db } = await import('$lib/server/db');
		const { siteSettings } = await import('$lib/server/db/schema');
		const { eq, like } = await import('drizzle-orm');
		const before = await db.select().from(siteSettings).where(like(siteSettings.key, 'homepage%'));
		const heading = async (read: () => Promise<{ sections: { heading: string }[] }>) =>
			(await read()).sections[0].heading;
		const config = (text: string) => {
			const next = createDefaultHomepageConfig();
			next.sections[0].heading = text;
			return next;
		};
		try {
			await homepage.saveHomepageConfig(config('Old'));
			const loaded = await homepage.getHomepageDraftConfig();
			await homepage.saveHomepageDraftConfig(config('Old'), JSON.stringify(loaded.sections));
			const opened = JSON.stringify((await homepage.getHomepageDraftConfig()).sections);
			let publish!: Promise<boolean>;
			await db.transaction(async (tx) => {
				await tx
					.select()
					.from(siteSettings)
					.where(eq(siteSettings.key, homepage.HOMEPAGE_LIVE_CONFIG_KEY))
					.for('update');
				publish = homepage.publishHomepageDraftConfig(config('New'), opened, null);
				await new Promise((done) => setTimeout(done, 200));
				expect(await heading(homepage.getHomepageDraftConfig)).toBe('Old');
			});
			expect(await publish).toBe(true);
			expect(await heading(homepage.getHomepageDraftConfig)).toBe('New');
			expect(await heading(homepage.getHomepageLiveConfig)).toBe('New');
			expect(await homepage.publishHomepageDraftConfig(config('Late'), opened, null)).toBe(false);
			expect(await heading(homepage.getHomepageLiveConfig)).toBe('New');
		} finally {
			await db.delete(siteSettings).where(like(siteSettings.key, 'homepage%'));
			if (before.length) await db.insert(siteSettings).values(before);
		}
	});
});
