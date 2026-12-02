import { describe, expect, it } from 'vitest';
import { htmlSelectorAdapter } from '../src/lib/server/ingestion/adapters/html-selector';
import { rssGenericAdapter } from '../src/lib/server/ingestion/adapters/rss-generic';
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
