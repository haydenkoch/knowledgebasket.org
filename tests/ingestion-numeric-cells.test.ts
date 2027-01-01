import { expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { apiJsonAdapter } from '../src/lib/server/ingestion/adapters/api-json';
import { csvImportAdapter } from '../src/lib/server/ingestion/adapters/csv-import';

it('keeps numeric spreadsheet cells such as ids and zip codes', async () => {
	const book = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(
		book,
		XLSX.utils.aoa_to_sheet([
			['id', 'name', 'zip'],
			[4821, 'Yurok Health Center', 95548]
		]),
		'Sheet1'
	);
	const raw = (XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('latin1');
	const parsed = await csvImportAdapter.parse(raw, {});
	// A row position instead of the id would match the wrong record once rows are reordered.
	expect(parsed.items[0]!.sourceItemId).toBe('4821');
	const { records } = await csvImportAdapter.normalize(parsed.items, 'red_pages', {});
	expect(records[0]).toMatchObject({ title: 'Yurok Health Center', zip: '95548' });
});

it('keeps a numeric id from a JSON source', async () => {
	const parsed = await apiJsonAdapter.parse(
		JSON.stringify({
			items: [{ id: 4821, title: 'Arts grant', url: 'https://example.org/g/4821' }]
		}),
		{ items_path: 'items' }
	);
	expect(parsed.items[0]!.sourceItemId).toBe('4821');
});
