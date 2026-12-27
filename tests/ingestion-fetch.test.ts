import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Every hostname resolves to a public address unless a test says otherwise; nothing leaves the process.
const lookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({ lookup, default: { lookup } }));

import { fetchText } from '../src/lib/server/ingestion/shared';
import { icalGenericAdapter } from '../src/lib/server/ingestion/adapters/ical-generic';
import type { SourceRecord } from '../src/lib/server/ingestion/types';

const fetchMock = vi.fn();
const icalSource = (url: string) =>
	({ fetchUrl: url, sourceUrl: url, adapterConfig: {} }) as unknown as SourceRecord;
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

beforeEach(() => {
	fetchMock.mockReset();
	lookup.mockReset();
	lookup.mockResolvedValue([{ address: '93.184.215.14', family: 4 }]);
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('ingestion fetches stay on public hosts', () => {
	it.each([
		'http://127.0.0.1/feed',
		'http://169.254.169.254/latest/meta-data',
		'http://[::1]/',
		'http://[::ffff:127.0.0.1]/'
	])('refuses %s before fetching', async (url) => {
		expect((await fetchText(url)).success).toBe(false);
		expect((await icalGenericAdapter.fetch(icalSource(url))).success).toBe(false);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('refuses hostnames that resolve to private addresses', async () => {
		lookup.mockResolvedValue([{ address: '10.0.0.8', family: 4 }]);
		expect((await fetchText('https://intranet.example.org/feed')).success).toBe(false);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('checks every redirect hop and follows them manually', async () => {
		for (const run of [
			(url: string) => fetchText(url),
			(url: string) => icalGenericAdapter.fetch(icalSource(url))
		]) {
			fetchMock.mockReset();
			fetchMock.mockResolvedValueOnce(redirect('http://169.254.169.254/latest'));
			const result = await run('https://feeds.example.org/a');
			expect(result.success).toBe(false);
			expect(fetchMock).toHaveBeenCalledTimes(1);
			expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
		}
	});

	it('follows safe redirects and stops after the hop limit', async () => {
		fetchMock
			.mockResolvedValueOnce(redirect('https://cdn.example.org/b'))
			.mockResolvedValueOnce(new Response('BEGIN:VCALENDAR'));
		const ok = await fetchText('https://feeds.example.org/a');
		expect(ok.rawContent).toBe('BEGIN:VCALENDAR');
		expect(fetchMock.mock.calls[1][0]).toBe('https://cdn.example.org/b');

		fetchMock.mockReset();
		fetchMock.mockImplementation(async () => redirect('https://feeds.example.org/loop'));
		expect((await fetchText('https://feeds.example.org/loop')).success).toBe(false);
		expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(6);
	});
});

describe('spreadsheet downloads', () => {
	it('keeps XLSX bytes intact so the workbook parses', async () => {
		const XLSX = await import('xlsx');
		const { csvImportAdapter } = await import('../src/lib/server/ingestion/adapters/csv-import');
		const sheet = XLSX.utils.json_to_sheet([{ id: '1', name: 'Café Ñandú' }]);
		const book = XLSX.utils.book_new();
		XLSX.utils.book_append_sheet(book, sheet, 'Sheet1');
		const bytes = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
		fetchMock.mockResolvedValueOnce(new Response(new Uint8Array(bytes)));
		const source = {
			adapterConfig: { file_url: 'https://data.example.org/list.xlsx' }
		} as unknown as SourceRecord;
		const fetched = await csvImportAdapter.fetch(source);
		expect(fetched.success).toBe(true);
		expect(fetched.contentSizeBytes).toBe(bytes.byteLength);
		const parsed = await csvImportAdapter.parse(fetched.rawContent!, {});
		expect(parsed.items[0]?.fields).toMatchObject({ id: '1', name: 'Café Ñandú' });
	});

	it('still decodes CSV downloads as UTF-8', async () => {
		const { csvImportAdapter } = await import('../src/lib/server/ingestion/adapters/csv-import');
		fetchMock.mockResolvedValueOnce(new Response('id,name\n1,Café\n'));
		const fetched = await csvImportAdapter.fetch({
			adapterConfig: { file_url: 'https://data.example.org/list.csv' }
		} as never);
		const parsed = await csvImportAdapter.parse(fetched.rawContent!, {});
		expect(parsed.items[0]?.fields).toMatchObject({ name: 'Café' });
	});
});

describe('download size cap', () => {
	const endless = () => {
		let sent = 0;
		const chunk = new Uint8Array(1024 * 1024);
		return new ReadableStream<Uint8Array>({
			pull(controller) {
				sent += 1;
				if (sent > 200) controller.close();
				else controller.enqueue(chunk);
			}
		});
	};

	it('stops reading a source body past the cap', async () => {
		fetchMock.mockResolvedValueOnce(new Response(endless()));
		const result = await fetchText('https://feeds.example.org/huge');
		expect(result.success).toBe(false);
		expect(result.errorMessage).toMatch(/larger than/);
	});
});
