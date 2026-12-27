import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Every hostname resolves to a public address; nothing leaves the process.
const lookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({ lookup, default: { lookup } }));

import { apiJsonAdapter } from '../src/lib/server/ingestion/adapters/api-json';
import type { SourceRecord } from '../src/lib/server/ingestion/types';

const fetchMock = vi.fn();
beforeEach(() => {
	fetchMock.mockReset();
	lookup.mockResolvedValue([{ address: '93.184.215.14', family: 4 }]);
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const source = {
	slug: 'cursor',
	sourceUrl: 'https://api.example.org/grants',
	fetchUrl: 'https://api.example.org/grants',
	adapterConfig: {
		items_path: 'items',
		pagination: { type: 'cursor', param_name: 'cursor', page_size: 2, max_pages: 4 }
	}
} as unknown as SourceRecord;

const ids = async () => {
	const result = await apiJsonAdapter.fetch(source);
	const parsed = JSON.parse(result.rawContent ?? '{}') as { items: Array<{ id: number }> };
	return parsed.items.map((item) => item.id);
};

// Cursor paging never sent a cursor, so it fetched the first page again and
// again and handed every item to the import once per page.
it('cursor paging follows the cursor the API returns', async () => {
	fetchMock.mockImplementation(async (url: string | URL) => {
		const cursor = new URL(String(url)).searchParams.get('cursor');
		return Response.json(
			cursor === 'p2'
				? { items: [{ id: 3 }] }
				: { items: [{ id: 1 }, { id: 2 }], next_cursor: 'p2' }
		);
	});
	expect(await ids()).toEqual([1, 2, 3]);
	expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('cursor paging stops when the API gives no next cursor', async () => {
	fetchMock.mockImplementation(async () => Response.json({ items: [{ id: 1 }, { id: 2 }] }));
	expect(await ids()).toEqual([1, 2]);
	expect(fetchMock).toHaveBeenCalledTimes(1);
});
