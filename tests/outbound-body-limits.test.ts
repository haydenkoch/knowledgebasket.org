import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchEventsFromIcalFeed } from '../src/lib/server/ical-feed';
import { enrichNormalizedRecords } from '../src/lib/server/ingestion/detail-enrichment';

// The body is small; only the declared length is oversize, which readBodyWithLimit refuses up front.
const oversize = (body: string) =>
	new Response(body, { headers: { 'content-length': String(500 * 1024 * 1024) } });

beforeEach(() => {
	vi.stubGlobal('fetch', vi.fn());
	vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('outbound reads stop at a size limit', () => {
	it('refuses an oversize ICS feed', async () => {
		const ics = [
			'BEGIN:VCALENDAR',
			'BEGIN:VEVENT',
			'UID:big-1',
			'SUMMARY:Gathering',
			'DTSTART:20270601T100000Z',
			'DTEND:20270601T120000Z',
			'END:VEVENT',
			'END:VCALENDAR'
		].join('\r\n');
		const range = { from: new Date('2027-01-01'), to: new Date('2028-01-01') };
		vi.mocked(fetch).mockResolvedValueOnce(new Response(ics));
		expect(await fetchEventsFromIcalFeed('https://93.184.215.14/cal.ics', range)).toHaveLength(1);

		vi.mocked(fetch).mockResolvedValueOnce(oversize(ics));
		await expect(fetchEventsFromIcalFeed('https://93.184.215.14/cal.ics', range)).rejects.toThrow(
			/larger than/
		);
	});

	it('refuses an oversize detail page', async () => {
		vi.mocked(fetch).mockResolvedValueOnce(
			oversize('<html><head><meta name="description" content="From the page"></head></html>')
		);
		const record = { coil: 'events', title: 'Gathering', url: 'https://93.184.215.14/e' };
		const result = await enrichNormalizedRecords(
			{ detailEnrichment: { enabled: true, fetchFrom: 'normalizedUrl' } } as never,
			[{}] as never,
			[record] as never
		);
		expect(result.records[0]).toEqual(record);
		expect(result.warnings.join(' ')).toMatch(/larger than/);
	});
});
