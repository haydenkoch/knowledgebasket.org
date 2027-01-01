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

const source = {
	slug: 'paged',
	sourceUrl: 'https://api.example.org/grants',
	fetchUrl: 'https://api.example.org/grants',
	adapterConfig: {
		items_path: 'items',
		pagination: { type: 'page', param_name: 'page', page_size: 2, max_pages: 5 }
	}
} as unknown as SourceRecord;

async function hashFor(firstPageTitle: string) {
	fetchMock.mockReset();
	fetchMock.mockImplementation(async (url: string | URL) => {
		const page = new URL(String(url)).searchParams.get('page');
		const items =
			page === '1'
				? [
						{ id: 1, title: firstPageTitle },
						{ id: 2, title: 'B' }
					]
				: [{ id: 3 }];
		return new Response(JSON.stringify({ items }), { status: 200 });
	});
	const result = await apiJsonAdapter.fetch(source);
	expect(result.success).toBe(true);
	return result.contentHash;
}

// The hash decides whether a check counts as "content changed", which feeds the
// source's stale warning. It used to cover the last page only.
it('a change on the first page of a paged API changes the content hash', async () => {
	expect(await hashFor('Old title')).not.toBe(await hashFor('New title'));
});
