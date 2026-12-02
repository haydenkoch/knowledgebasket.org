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
