import { expect, it } from 'vitest';
import { csvImportAdapter } from '../src/lib/server/ingestion/adapters/csv-import';
import type { NormalizedRedPagesEntry } from '../src/lib/server/ingestion/types';

async function titles(csv: string) {
	const parsed = await csvImportAdapter.parse(csv, {});
	const normalized = await csvImportAdapter.normalize(parsed.items, 'red_pages', {});
	return (normalized.records as NormalizedRedPagesEntry[]).map((record) => [
		record.title,
		record.city
	]);
}

// Excel saves "CSV UTF-8" with a byte-order mark, which glued itself to the
// first column name; that column was then never found and every row was
// imported as "Untitled listing".
it('a spreadsheet saved by Excel keeps its first column', async () => {
	expect(await titles('\ufeffname,city\nBasket Shop,Ukiah\n')).toEqual([['Basket Shop', 'Ukiah']]);
});

it('column names match whatever their capitals or spacing', async () => {
	expect(await titles('Name, City\nBasket Shop,Ukiah\n')).toEqual([['Basket Shop', 'Ukiah']]);
});
