import { describe, expect, it, vi } from 'vitest';
import { htmlSelectorAdapter } from '../src/lib/server/ingestion/adapters/html-selector';
import { rssGenericAdapter } from '../src/lib/server/ingestion/adapters/rss-generic';
import type { IngestionAdapter } from '../src/lib/server/ingestion/types';
import {
	publishingFlagsFor,
	publishingLabel,
	publishingModeOf
} from '../src/lib/admin/source-publishing';

describe('source publishing modes', () => {
	it('round-trips each mode through its flags', () => {
		for (const mode of ['review', 'publish_new', 'publish_all'] as const) {
			expect(publishingModeOf(publishingFlagsFor(mode))).toBe(mode);
		}
	});

	it('falls back to review for unknown values', () => {
		expect(publishingFlagsFor(null)).toEqual({
			reviewRequired: true,
			autoApprove: false,
			autoApplyUpdates: false
		});
		expect(publishingFlagsFor('publish_everything')).toEqual(publishingFlagsFor('review'));
	});

	it('treats legacy rows with both flags set as review', () => {
		expect(
			publishingModeOf({ reviewRequired: true, autoApprove: true, autoApplyUpdates: true })
		).toBe('review');
		expect(
			publishingLabel({ reviewRequired: false, autoApprove: true, autoApplyUpdates: false })
		).toBe('Publish new items automatically');
	});
});

describe('event dates', () => {
	it('rejects events whose source lists no date instead of inventing one', async () => {
		const item = {
			fields: { title: 'Undated gathering', url: 'https://example.invalid/e' },
			sourceItemId: 'e',
			sourceItemUrl: null
		};
		for (const adapter of [htmlSelectorAdapter, rssGenericAdapter]) {
			const result = await adapter.normalize([item], 'events', {});
			expect(result.records).toHaveLength(0);
			expect(result.errors[0]?.message).toBe('The source lists no date for this event');
		}
	});

	it('lets a detail page supply the date, and drops events still undated after it', async () => {
		vi.stubEnv('DATABASE_URL', process.env.DATABASE_URL ?? 'postgres://unused');
		const { dropUndatedEvents } = await import('../src/lib/server/ingestion/pipeline');
		const { enrichNormalizedRecords } =
			await import('../src/lib/server/ingestion/detail-enrichment');
		const config = { detailEnrichment: { enabled: true, fetchFrom: 'sourceItemUrl' } };
		const items = ['dated', 'undated'].map((id) => ({
			fields: { title: id, url: `https://example.com/${id}` },
			sourceItemId: id,
			sourceItemUrl: `https://example.com/${id}`
		}));
		const normalized = await htmlSelectorAdapter.normalize(items, 'events', config);
		expect(normalized.errors).toEqual([]);
		expect(
			normalized.records.map((record) => record.coil === 'events' && record.start_date)
		).toEqual(['', '']);

		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => ({
				ok: true,
				status: 200,
				text: async () =>
					url.endsWith('/dated')
						? '<html><body><div class="tribe-events-content">Date: 2026-05-10</div></body></html>'
						: '<html><body><div class="tribe-events-content">No date here.</div></body></html>'
			}))
		);
		const enrichment = await enrichNormalizedRecords(config, items, normalized.records);
		const result = dropUndatedEvents(items, enrichment);
		expect(result.sourceItems.map((item) => item.sourceItemId)).toEqual(['dated']);
		expect(result.enrichment.records).toHaveLength(1);
		expect(result.enrichment.records[0]).toMatchObject({ start_date: '2026-05-10T07:00:00.000Z' });
		expect(result.enrichment.diagnostics).toHaveLength(1);
		expect(result.errors).toEqual([
			expect.objectContaining({ itemIndex: 1, message: 'The source lists no date for this event' })
		]);
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});
});

describe('normalizing items', () => {
	it('keeps each record paired with its item when earlier items fail', async () => {
		vi.stubEnv('DATABASE_URL', process.env.DATABASE_URL ?? 'postgres://unused');
		const { normalizeAligned } = await import('../src/lib/server/ingestion/pipeline');
		const adapter = {
			normalize: async (items: Array<{ fields: Record<string, unknown> }>) => {
				const records = items
					.filter((item) => item.fields.title)
					.map((item) => ({ coil: 'funding', title: item.fields.title }));
				return { success: true, records, errors: [] };
			}
		} as unknown as IngestionAdapter;
		const items = [
			{ fields: {}, sourceItemId: 'a', sourceItemUrl: null },
			{ fields: { title: 'B' }, sourceItemId: 'b', sourceItemUrl: null }
		];
		const aligned = await normalizeAligned(adapter, items, 'funding', {});
		expect(aligned.items.map((item) => item.sourceItemId)).toEqual(['b']);
		expect(aligned.result.records).toEqual([{ coil: 'funding', title: 'B' }]);
		vi.unstubAllEnvs();
	});
});

describe('updating a published listing', () => {
	it('never clears an organization, and replaces one only with a reviewer', async () => {
		vi.stubEnv('DATABASE_URL', process.env.DATABASE_URL ?? 'postgres://unused');
		const { buildManagedPatch } = await import('../src/lib/server/import-candidates');
		const live = { organizationId: 'curated', venueId: null };
		const keys = ['status', 'organizationId', 'venueId'];
		const payload = { status: 'published', organizationId: null, venueId: 'venue' };
		expect(buildManagedPatch(payload, null, live, null, keys)).toEqual({
			status: 'published',
			venueId: 'venue'
		});
		const replacing = { status: 'published', organizationId: 'other', venueId: null };
		expect(buildManagedPatch(replacing, null, live, null, keys)).toEqual({ status: 'published' });
		expect(buildManagedPatch(replacing, null, live, 'reviewer', keys)).toEqual({
			status: 'published',
			organizationId: 'other'
		});
		vi.unstubAllEnvs();
	});
});
