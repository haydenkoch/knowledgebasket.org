import { expect, it } from 'vitest';
import { publicSearchPresets } from '../src/lib/search/public-search-presets';

it('counts "upcoming 30 days" from today in Pacific time', () => {
	// 9pm on 31 December in California is already 1 January in UTC.
	const events = publicSearchPresets(new Date('2027-01-01T05:00:00Z'))[0];
	const link = new URL(events.quickLinks[0].href, 'http://localhost');
	expect(link.searchParams.get('from')).toBe('2026-12-31');
	expect(link.searchParams.get('to')).toBe('2027-01-30');
});
