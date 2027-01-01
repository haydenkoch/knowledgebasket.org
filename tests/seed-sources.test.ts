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
		expect(rows).toHaveLength(149);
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
			expect(['discovered', 'configuring']).toContain(row.status);
			expect(row.adapterConfig, row.slug).not.toHaveProperty('aiEnrichment.enabled', true);
		}
	});

	it('never lists the same source or fetch URL twice', () => {
		const sourceUrls = rows.map((row) => row.sourceUrl);
		const fetchUrls = rows.flatMap((row) => (row.fetchUrl ? [row.fetchUrl] : []));
		for (const urls of [sourceUrls, fetchUrls])
			expect(urls.filter((url, index) => urls.indexOf(url) !== index)).toEqual([]);
	});

	it.each(rows.map((row) => [row.slug, row] as const))(
		'%s has a valid config for its coils',
		(_slug, row) => {
			expect(row.coils?.length).toBeGreaterThan(0);
			expect(() => new URL(row.fetchUrl ?? row.sourceUrl)).not.toThrow();
			if (row.ingestionMethod === 'manual_with_reminder') {
				// A person visits these, so there is no adapter to check.
				expect(row.adapterType).toBeNull();
				return;
			}

			const adapter = adapterRegistry.get(row.adapterType);
			expect(adapter, `adapter ${row.adapterType}`).toBeDefined();
			for (const coil of row.coils ?? []) expect(adapter!.supportedCoils).toContain(coil);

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
	it('never enables a source or grants publishing rights from a seed file', () => {
		const [row] = seedSourceRows([
			{
				name: 'Unreviewed',
				source_url: 'https://example.org',
				enabled: true,
				status: 'active',
				auto_approve: true,
				review_required: false
			}
		]);
		expect(row).toMatchObject({
			enabled: false,
			status: 'discovered',
			autoApprove: false,
			autoApplyUpdates: false,
			reviewRequired: true
		});
	});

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

	it('preserves operator edits even when the seed changes', async () => {
		const slug = `seed-test-${Date.now()}`;
		const entry: SeedSource = {
			name: 'Seed test',
			slug,
			sourceUrl: `https://example.org/${slug}`,
			coils: ['events'],
			adapterType: 'rss_generic',
			adapterConfig: { maxItems: 10 },
			fetchCadence: 'daily',
			stewardNotes: 'Seeded'
		};
		await expect(
			database.transaction(async (tx) => {
				expect(await upsertSeedSources(tx, [entry])).toBe(1);
				const [edited] = await tx
					.update(schema.sources)
					.set({
						name: 'Hand-edited',
						description: 'Reviewed',
						adapterConfig: { maxItems: 20, aiEnrichment: { enabled: false } },
						dedupeStrategies: ['external_id'],
						dedupeConfig: { threshold: 0.9 },
						enabled: true,
						status: 'active',
						autoApprove: true,
						autoApplyUpdates: true,
						reviewRequired: false,
						confidenceScore: 5,
						fetchCadence: 'every_6h',
						healthStatus: 'healthy',
						stewardNotes: 'Checked by a steward'
					})
					.where(eq(schema.sources.slug, slug))
					.returning();

				expect(
					await upsertSeedSources(tx, [
						{ ...entry, sourceUrl: entry.sourceUrl + '/changed', adapterConfig: { maxItems: 25 } }
					])
				).toBe(0);
				const [row] = await tx.select().from(schema.sources).where(eq(schema.sources.slug, slug));
				expect(row).toEqual(edited);
				throw new Rollback();
			})
		).rejects.toBeInstanceOf(Rollback);
	});

	it('skips source and fetch URL aliases even after an operator disables a source', async () => {
		const slug = `seed-test-${Date.now()}`;
		const entry = {
			name: 'Original',
			slug,
			sourceUrl: `https://example.org/${slug}`,
			fetchUrl: `https://example.org/${slug}/feed`
		};
		await expect(
			database.transaction(async (tx) => {
				expect(await upsertSeedSources(tx, [entry])).toBe(1);
				const aliases = [
					{ ...entry, slug: slug + '-same-source', fetchUrl: undefined },
					{ ...entry, slug: slug + '-same-feed', sourceUrl: entry.sourceUrl + '/new' }
				];
				expect(await upsertSeedSources(tx, aliases)).toBe(0);
				await tx
					.update(schema.sources)
					.set({ status: 'disabled' })
					.where(eq(schema.sources.slug, slug));
				expect(await upsertSeedSources(tx, aliases)).toBe(0);
				throw new Rollback();
			})
		).rejects.toBeInstanceOf(Rollback);
	});
});
