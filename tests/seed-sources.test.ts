import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { adapterRegistry } from '../src/lib/server/ingestion/registry';
import { validateSourceConfig } from '../src/lib/server/ingestion/validation';
import { seedSourceRows, type SeedSource } from '../src/lib/server/ingestion/seed-sources';
import type { SourceRecord } from '../src/lib/server/ingestion/types';

const coilSources = JSON.parse(
	readFileSync(join(process.cwd(), 'source-ops', 'data', 'coil-sources.json'), 'utf-8')
) as SeedSource[];

describe('coil source seed file', () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	const rows = seedSourceRows(coilSources);

	it('keeps every entry, with a unique slug', () => {
		expect(rows).toHaveLength(coilSources.length);
		const slugs = coilSources.map((entry) => entry.slug);
		expect(slugs.every(Boolean)).toBe(true);
		expect(new Set(slugs).size).toBe(slugs.length);
	});

	it('starts every source switched off and reviewed', () => {
		for (const row of rows) {
			expect(row.enabled, row.slug).toBe(false);
			expect(row.autoApprove, row.slug).toBe(false);
			expect(row.reviewRequired, row.slug).toBe(true);
		}
	});

	it.each(rows.map((row) => [row.slug, row] as const))(
		'%s has a valid adapter config for its coils',
		(_slug, row) => {
			const adapter = adapterRegistry.get(row.adapterType);
			expect(adapter, `adapter ${row.adapterType}`).toBeDefined();
			for (const coil of row.coils ?? []) expect(adapter!.supportedCoils).toContain(coil);
			expect(row.coils?.length).toBeGreaterThan(0);
			expect(() => new URL(row.fetchUrl ?? row.sourceUrl)).not.toThrow();

			// USAJOBS headers resolve from the environment at run time.
			vi.stubEnv('USAJOBS_API_KEY', 'test-key');
			vi.stubEnv('USAJOBS_USER_AGENT', 'test@example.org');

			const result = validateSourceConfig({
				id: '00000000-0000-0000-0000-000000000000',
				...row
			} as unknown as SourceRecord);
			expect(result.errors, row.slug).toEqual([]);
			expect(result.valid).toBe(true);
		}
	);
});

describe('seedSourceRows', () => {
	it('fills defaults, accepts snake_case and drops entries without a URL', () => {
		const rows = seedSourceRows([
			{ name: 'Tribal Events!', source_url: 'https://example.org/events', coils: ['events'] },
			{ name: 'Tribal Events!', sourceUrl: 'https://example.org/other' },
			{ name: 'No URL' }
		]);
		expect(rows.map((row) => row.slug)).toEqual(['tribal-events', 'tribal-events-1']);
		expect(rows[0]).toMatchObject({
			sourceUrl: 'https://example.org/events',
			enabled: false,
			autoApprove: false,
			reviewRequired: true,
			status: 'discovered',
			fetchCadence: 'manual',
			dedupeStrategies: ['url_match']
		});
	});
});

describe.runIf(Boolean(process.env.DATABASE_URL))('upsertSeedSources (database)', () => {
	let schema: typeof import('../src/lib/server/db/schema');
	let database: (typeof import('../src/lib/server/db'))['db'];
	let eq: (typeof import('drizzle-orm'))['eq'];
	let upsertSeedSources: (typeof import('../src/lib/server/ingestion/seed-sources'))['upsertSeedSources'];

	beforeAll(async () => {
		schema = await import('../src/lib/server/db/schema');
		({ db: database } = await import('../src/lib/server/db'));
		({ eq } = await import('drizzle-orm'));
		({ upsertSeedSources } = await import('../src/lib/server/ingestion/seed-sources'));
	});

	class Rollback extends Error {}

	it('refreshes how a source is read but keeps what operators set', async () => {
		const slug = `seed-test-${Date.now()}`;
		const entry: SeedSource = {
			name: 'Seed test',
			slug,
			sourceUrl: 'https://example.org/feed',
			coils: ['events'],
			adapterType: 'rss_generic',
			adapterConfig: { maxItems: 10 },
			fetchCadence: 'daily',
			stewardNotes: 'Seeded'
		};
		await expect(
			database.transaction(async (tx) => {
				await upsertSeedSources(tx, [entry]);
				await tx
					.update(schema.sources)
					.set({
						enabled: true,
						status: 'active',
						autoApprove: true,
						reviewRequired: false,
						fetchCadence: 'every_6h',
						healthStatus: 'healthy',
						stewardNotes: 'Checked by a steward'
					})
					.where(eq(schema.sources.slug, slug));

				await upsertSeedSources(tx, [
					{ ...entry, name: 'Seed test, renamed', adapterConfig: { maxItems: 25 } }
				]);
				const [row] = await tx.select().from(schema.sources).where(eq(schema.sources.slug, slug));
				expect(row).toMatchObject({
					name: 'Seed test, renamed',
					adapterConfig: { maxItems: 25 },
					enabled: true,
					status: 'active',
					autoApprove: true,
					reviewRequired: false,
					fetchCadence: 'every_6h',
					healthStatus: 'healthy',
					stewardNotes: 'Checked by a steward'
				});
				throw new Rollback();
			})
		).rejects.toBeInstanceOf(Rollback);
	});

	it('updates a starter source that shares a URL with a coil entry instead of failing', async () => {
		const starter = JSON.parse(
			readFileSync(join(process.cwd(), 'tests', 'fixtures', 'automated-seed-sources.json'), 'utf-8')
		) as SeedSource[];
		const coilPowwows = coilSources.find(
			(entry) => entry.sourceUrl === 'https://calendar.powwows.com/'
		)!;
		await expect(
			database.transaction(async (tx) => {
				await upsertSeedSources(tx, starter);
				await upsertSeedSources(tx, coilSources);
				const rows = await tx
					.select()
					.from(schema.sources)
					.where(eq(schema.sources.sourceUrl, 'https://calendar.powwows.com/'));
				expect(rows).toHaveLength(1);
				expect(rows[0]).toMatchObject({ slug: 'powwow-calendar', name: coilPowwows.name });
				throw new Rollback();
			})
		).rejects.toBeInstanceOf(Rollback);
	});
});
