import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Every hostname resolves to a public address; nothing leaves the process.
const lookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({ lookup, default: { lookup } }));

import { apiJsonAdapter } from '../src/lib/server/ingestion/adapters/api-json';
import type { SourceRecord } from '../src/lib/server/ingestion/types';

const fetchMock = vi.fn();
beforeEach(() => {
	lookup.mockResolvedValue([{ address: '93.184.215.14', family: 4 }]);
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const source = { slug: 'bia-tribal-leaders', adapterConfig: {} } as unknown as SourceRecord;

const row = {
	OBJECTID: 7,
	tribefullname: 'Example Tribe of the Sample Valley',
	tribealternatename: 'Sample Valley',
	biaregion: 'Pacific',
	physicaladdress: '1 Example Road',
	city: 'Sampleton',
	state: 'CA',
	zipcode: '00000',
	website: 'https://tribe.example.org'
};

it('asks the tribes directory for named columns and keeps only those', async () => {
	fetchMock.mockImplementation(async () => {
		const features = [{ attributes: { ...row, extracolumn: 'not asked for' } }];
		return new Response(JSON.stringify({ features }), { status: 200 });
	});

	const fetched = await apiJsonAdapter.fetch(source);
	expect(fetched.success).toBe(true);

	const requested = new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('outFields');
	expect(requested?.split(',')).toEqual(Object.keys(row));
	expect(JSON.parse(fetched.rawContent!)).toEqual({ items: [row] });

	const { items } = await apiJsonAdapter.parse(fetched.rawContent!, {});
	expect(items[0].fields).toEqual(row);
	expect(items[0].sourceItemId).toBe('7');

	const { records } = await apiJsonAdapter.normalize(items, 'red_pages', {});
	expect(records[0]).toMatchObject({
		title: row.tribefullname,
		address: row.physicaladdress,
		region: row.state,
		service_area: row.biaregion,
		website: expect.stringContaining('tribe.example.org')
	});
});
