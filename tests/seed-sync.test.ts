import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SeedSource } from '../src/lib/server/ingestion/seed-sources';
import {
	describeChange,
	formatSeedSync,
	SYNCED_FIELDS,
	syncSeedSources
} from '../src/lib/server/ingestion/seed-sync';

const readSeed = (name: string) =>
	JSON.parse(readFileSync(`source-ops/data/${name}`, 'utf8')) as SeedSource[];

describe('describeChange', () => {
	it('lists each setting that differs and leaves the rest out', () => {
		expect(
			describeChange(
				'adapterConfig',
				{ maxItems: 50, itemSelector: 'article', baseUrl: 'https://example.org' },
				{ maxItems: 60, itemSelector: 'article', pagination: { max_pages: 6 } }
			)
		).toEqual([
			{ field: 'adapterConfig.maxItems', from: '50', to: '60' },
			{ field: 'adapterConfig.baseUrl', from: '"https://example.org"', to: '(none)' },
			{ field: 'adapterConfig.pagination', from: '(none)', to: '{"max_pages":6}' }
		]);
	});

	it.each([
		['adapterConfig', { headers: { 'X-Custom': 'hunter2' } }],
		['adapterConfig', { query: { api_key: 'hunter2' } }],
		['adapterConfig', { auth: { user: 'hunter2' } }],
		['adapterConfig', { note: 'Bearer hunter2' }],
		['adapterConfig', { value: 'hunter2hunter2hunter2' }],
		['adapterConfig', { value: 'aaaaaaaa-hunter2-aaaa-aaaa' }],
		['fetchUrl', 'https://example.org/feed?format=rss&api_key=hunter2&page=1'],
		['fetchUrl', 'https://staff:hunter2@example.org/feed'],
		['stewardNotes', 'The password: hunter2 was sent by email']
	])('hides credentials in %s %j', (field, value) => {
		for (const changes of [
			describeChange(field, value, null),
			describeChange(field, typeof value === 'string' ? '' : {}, value)
		]) {
			expect(JSON.stringify(changes)).toContain('[hidden]');
			expect(JSON.stringify(changes)).not.toContain('hunter2');
		}
	});

	it('shows which variable holds a credential', () => {
		const headers = { 'Authorization-Key': 'ENV:USAJOBS_API_KEY' };
		expect(describeChange('adapterConfig', {}, { headers })[0].to).toContain('ENV:USAJOBS_API_KEY');
	});
});

describe.runIf(Boolean(process.env.DATABASE_URL))('syncSeedSources (database)', () => {
	let sources: (typeof import('../src/lib/server/db/schema'))['sources'];
	let database: (typeof import('../src/lib/server/db'))['db'];
	let upsertSeedSources: (typeof import('../src/lib/server/ingestion/seed-sources'))['upsertSeedSources'];
	let eq: (typeof import('drizzle-orm'))['eq'];

	beforeAll(async () => {
		({ sources } = await import('../src/lib/server/db/schema'));
		({ db: database } = await import('../src/lib/server/db'));
		({ upsertSeedSources } = await import('../src/lib/server/ingestion/seed-sources'));
		({ eq } = await import('drizzle-orm'));
	});

	class Rollback extends Error {}
	type Tx = Parameters<Parameters<(typeof database)['transaction']>[0]>[0];

	/** Runs against an empty sources table, then puts everything back. */
	async function withNoSources(test: (tx: Tx) => Promise<void>) {
		await expect(
			database.transaction(async (tx) => {
				await tx.delete(sources);
				await test(tx);
				throw new Rollback();
			})
		).rejects.toBeInstanceOf(Rollback);
	}

	const entry = (slug: string, changes: Partial<SeedSource> = {}): SeedSource => ({
		name: slug,
		slug,
		sourceUrl: `https://example.org/${slug}`,
		fetchUrl: `https://example.org/${slug}/old`,
		coils: ['jobs'],
		ingestionMethod: 'html_scrape',
		adapterType: 'html_selector',
		adapterConfig: { itemSelector: 'article', maxItems: 50 },
		fetchCadence: 'daily',
		stewardNotes: 'First version',
		...changes
	});
	const fixed: Partial<SeedSource> = {
		fetchUrl: 'https://example.org/feed',
		ingestionMethod: 'rss_import',
		adapterType: 'rss_generic',
		adapterConfig: { maxItems: 60 },
		fetchCadence: 'weekly',
		stewardNotes: 'Second version'
	};
	const read = (tx: Tx) => tx.select().from(sources).orderBy(sources.slug);
	const slugs = (entries: Array<{ slug: string }>) => entries.map(({ slug }) => slug);

	it('brings a database seeded from the first catalog up to the current one, once', async () => {
		const seed = readSeed('coil-sources.json');
		const history = readSeed('coil-sources.history.json');
		const first = seed.map((now) => history.find(({ slug }) => slug === now.slug) ?? now);
		await withNoSources(async (tx) => {
			expect(await upsertSeedSources(tx, seed)).toBe(seed.length);
			const wanted = await read(tx);
			await tx.delete(sources);
			await upsertSeedSources(tx, first);
			await tx.update(sources).set({ enabled: true, status: 'active' });

			const before = await read(tx);
			const dryRun = await syncSeedSources(tx, seed, history);
			expect(await read(tx)).toEqual(before);
			expect(dryRun.updates).toHaveLength(new Set(history.map(({ slug }) => slug)).size);

			const applied = await syncSeedSources(tx, seed, history, { apply: true });
			expect(applied).toEqual(dryRun);
			for (const [index, row] of (await read(tx)).entries())
				for (const field of SYNCED_FIELDS) expect(row[field]).toEqual(wanted[index][field]);

			const manual = applied.updates.filter((update) => update.becomesManual);
			expect(slugs(manual)).toEqual([
				'jobs-united-auburn-indian-community',
				'jobs-usajobs-indian-country-agencies'
			]);
			expect(formatSeedSync(applied, true)).toContain('It is currently enabled.');

			const again = await syncSeedSources(tx, seed, history, { apply: true });
			expect(again.updates).toEqual([]);
			expect(again.unchanged).toHaveLength(seed.length);
			expect(formatSeedSync(again, true)).toContain('Nothing to change.');
		});
	});

	it('updates sources still on the settings from before the job type rules', async () => {
		const changed = ['jobs-native-americans-in-philanthropy', 'jobs-tribal-college-journal'];
		const seed = readSeed('coil-sources.json').filter(({ slug }) => changed.includes(slug!));
		const previous = structuredClone(seed);
		for (const { adapterConfig } of previous)
			delete (adapterConfig as { fieldRules: Record<string, unknown> }).fieldRules.job_type;
		await withNoSources(async (tx) => {
			await upsertSeedSources(tx, previous);
			const report = await syncSeedSources(tx, seed, readSeed('coil-sources.history.json'), {
				apply: true
			});
			expect(report.handEdited).toEqual([]);
			expect(slugs(report.updates)).toEqual(changed);
		});
	});

	it('changes only how the source is read', async () => {
		await withNoSources(async (tx) => {
			await upsertSeedSources(tx, [entry('sync-a')]);
			const checked = new Date('2027-01-05T10:00:00Z');
			const [before] = await tx
				.update(sources)
				.set({
					name: 'Renamed by staff',
					enabled: true,
					status: 'paused',
					pauseReason: 'Waiting on a reply',
					healthStatus: 'degraded',
					consecutiveFailureCount: 2,
					quarantined: true,
					quarantineReason: 'Bad dates',
					reviewRequired: false,
					autoApprove: true,
					autoApplyUpdates: true,
					confidenceScore: 5,
					attributionText: 'Thanks',
					dedupeStrategies: ['external_id'],
					dedupeConfig: { threshold: 0.9 },
					lastCheckedAt: checked,
					lastSuccessfulFetchAt: checked,
					lastContentChangeAt: checked,
					lastContentHash: 'abc',
					nextCheckAt: checked,
					totalItemsImported: 7
				})
				.returning();
			await syncSeedSources(tx, [entry('sync-a', fixed)], [entry('sync-a')], { apply: true });
			const [after] = await read(tx);
			expect(after).toEqual({
				...before,
				...fixed,
				// Follows the new weekly cadence.
				nextCheckAt: new Date('2027-01-12T10:00:00Z'),
				updatedAt: after.updatedAt
			});
		});
	});

	it('leaves a source with a hand-edited setting alone and says so', async () => {
		await withNoSources(async (tx) => {
			await upsertSeedSources(tx, [entry('sync-edited'), entry('sync-half', { ...fixed })]);
			await tx
				.update(sources)
				.set({ enabled: true, adapterConfig: { itemSelector: 'li.job', maxItems: 50 } })
				.where(eq(sources.slug, 'sync-edited'));
			// A mix of old and current seed values is not an edit.
			await tx
				.update(sources)
				.set({ stewardNotes: 'First version' })
				.where(eq(sources.slug, 'sync-half'));
			const [before] = await read(tx);
			const manual = { ingestionMethod: 'manual_only', fetchCadence: 'manual' } as const;
			const report = await syncSeedSources(
				tx,
				[entry('sync-edited', manual), entry('sync-half', fixed)],
				[entry('sync-edited'), entry('sync-half')],
				{ apply: true }
			);
			expect((await read(tx))[0]).toEqual(before);
			expect(slugs(report.updates)).toEqual(['sync-half']);
			expect(report.handEdited).toMatchObject([{ slug: 'sync-edited', fields: ['adapterConfig'] }]);
			expect(formatSeedSync(report, true)).toContain('It is enabled, so it can still be fetched.');
		});
	});

	it('skips retired sources and reports slugs on one side only', async () => {
		await withNoSources(async (tx) => {
			await upsertSeedSources(tx, [entry('sync-a'), entry('sync-b'), entry('sync-extra')]);
			for (const [slug, status] of [
				['sync-a', 'disabled'],
				['sync-b', 'deprecated']
			] as const)
				await tx.update(sources).set({ status }).where(eq(sources.slug, slug));
			const before = await read(tx);
			const report = await syncSeedSources(
				tx,
				[
					entry('sync-a', fixed),
					entry('sync-b', { ...fixed, fetchUrl: 'https://example.org/b' }),
					entry('sync-new')
				],
				[entry('sync-a'), entry('sync-b')],
				{ apply: true }
			);
			expect(await read(tx)).toEqual(before);
			expect(report).toMatchObject({
				updates: [],
				retired: ['sync-a', 'sync-b'],
				notInDatabase: ['sync-new'],
				notInSeed: ['sync-extra']
			});
		});
	});

	it('skips a URL another active source uses, and takes one given up in the same sync', async () => {
		await withNoSources(async (tx) => {
			const [a, b, c] = ['sync-a', 'sync-b', 'sync-c'].map((slug) => entry(slug));
			await upsertSeedSources(tx, [a, b, c, entry('sync-staff', { fetchUrl: fixed.fetchUrl })]);
			const report = await syncSeedSources(
				tx,
				[
					{ ...a, fetchUrl: b.fetchUrl },
					entry('sync-b', { fetchUrl: undefined }),
					{ ...c, ...fixed }
				],
				[a, b, c],
				{ apply: true }
			);
			expect(slugs(report.updates)).toEqual(['sync-b', 'sync-a']);
			expect(report.conflicts).toMatchObject([{ slug: 'sync-c', heldBy: 'sync-staff' }]);
			const rows = await read(tx);
			expect(rows.map((row) => row.fetchUrl)).toEqual([
				b.fetchUrl,
				null,
				c.fetchUrl,
				fixed.fetchUrl
			]);
			expect(rows[2].adapterType).toBe('html_selector');
		});
	});
});
