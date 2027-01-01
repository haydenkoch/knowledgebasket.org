import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Source fetches check DNS before connecting; these hosts are answered by a stubbed fetch.
vi.mock('node:dns/promises', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:dns/promises')>();
	const lookup = (async () => [
		{ address: '93.184.215.14', family: 4 }
	]) as unknown as typeof actual.lookup;
	return { ...actual, lookup, default: { ...actual, lookup } };
});

// Saving is checked without a database: lookups answer from `found`, and nothing may be written.
const found = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock('$lib/server/db', () => {
	const query = {
		from: () => query,
		where: () => query,
		limit: async () => found.rows
	};
	const write = () => {
		throw new Error('nothing should be written');
	};
	return { db: { select: () => query, insert: write, update: write } };
});

import { sourceChangeHash } from '../src/lib/server/ingestion/dedupe';
import { listingText } from '../src/lib/server/ingestion/descriptions';
import { enrichNormalizedRecords } from '../src/lib/server/ingestion/detail-enrichment';
import { listedHashes, upsertImportedCandidate } from '../src/lib/server/ingestion/pipeline';
import type { AdapterConfig, NormalizedJob } from '../src/lib/server/ingestion/types';

const PAGE = `<!doctype html>
<html>
	<head>
		<meta name="description" content="Example Health: caring for our community" />
		<meta property="og:image" content="https://jobs.example.invalid/logo.png" />
	</head>
	<body>
		<nav>Home | About us</nav>
		<main class="job">
			<h2 onclick="track()">About the job</h2>
			<p style="color: red">Keep the clinic schedule in order.<img src="/banner.png" /></p>
			<dl><dt>Status</dt><dd>Full-Time</dd><dt>Pay Range</dt><dd>$20.00 - $24.00 per hour</dd></dl>
			<p>Read the <a href="/duties.pdf">duty statement</a> or
				<a href="javascript:alert(1)">this</a>.</p>
			<p>Email your resume to hiring@example.invalid or call (707) 555-0147.</p>
			<p>Questions: <a href="/cdn-cgi/l/email-protection#0a1b"><span class="__cf_email__">[email&#160;protected]</span></a></p>
			<script>window.visitor = 1;</script>
			<form><label>Your name</label><input /></form>
		</main>
		<footer>Copyright Example Health</footer>
	</body>
</html>`;

const config = (selectors: Record<string, unknown>) =>
	({
		detailEnrichment: { enabled: true, selectorsOnly: true, selectors }
	}) as unknown as AdapterConfig;

const FULL = config({
	description: { selector: 'main.job', extract: 'html', remove: 'dl' },
	salary_description: {
		selector: 'main.job',
		pattern: 'Pay Range (\\$[\\d.]+ - \\$[\\d.]+ per hour)'
	},
	job_type: { selector: 'main.job', pattern: 'Status (Full-Time|Part-Time)' }
});

const listed = (url: string) =>
	({
		coil: 'jobs',
		title: 'Scheduling Clerk',
		description: null,
		url,
		organization_name: 'Example Health'
	}) as unknown as NormalizedJob;

const read = async (url: string, settings = FULL) => {
	const record = listed(url);
	const result = await enrichNormalizedRecords(
		settings,
		[{ fields: {}, sourceItemId: url, sourceItemUrl: url }],
		[record]
	);
	return { record, result, filled: result.records[0] as NormalizedJob };
};

const html = () => new Response(PAGE, { headers: { 'content-type': 'text/html' } });

describe('reading a listing’s own page', () => {
	beforeEach(() => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => html())
		);
		found.rows = [];
		// Reading starts at the first listing unless a test says otherwise.
		vi.spyOn(Math, 'random').mockReturnValue(0);
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('takes only the listing text, cleaned and without contact details', async () => {
		const { filled, result } = await read('https://jobs.example.invalid/jobs/clerk');
		const text = listingText(filled.description)!;

		expect(text).toContain('<h2>About the job</h2>');
		expect(text).toContain('Keep the clinic schedule in order.');
		expect(text).toContain('href="https://jobs.example.invalid/duties.pdf"');
		for (const absent of [
			'About us',
			'Copyright',
			'caring for our community',
			'onclick',
			'style=',
			'<img',
			'javascript:',
			'window.visitor',
			'Your name',
			'hiring@',
			'555-0147',
			'hidden.invalid',
			'email-protection',
			'protected]',
			'Pay Range'
		]) {
			expect(text).not.toContain(absent);
		}
		// No guesses from the rest of the page: no picture, place, link or date.
		expect(result.imageCandidates[0]).toEqual([]);
		expect(filled.image_url).toBeUndefined();
		expect(filled).not.toHaveProperty('location_name');
		expect(Object.keys(result.urlRoles[0]!)).toEqual([]);
	});

	it('fills pay and job type only where the page states them', async () => {
		const { filled } = await read('https://jobs.example.invalid/jobs/clerk');
		expect(filled).toMatchObject({
			job_type: 'full_time',
			salary_min: 20,
			salary_max: 24,
			salary_period: 'hourly',
			salary_description: '$20.00 - $24.00 per hour'
		});
	});

	it('leaves the description empty when the page does not have the part asked for', async () => {
		const { filled } = await read(
			'https://jobs.example.invalid/jobs/clerk',
			config({ description: { selector: '.missing', extract: 'html' } })
		);
		expect(filled.description).toBeNull();
	});

	it('still knows the listing by what the list said about it', async () => {
		const { record, result, filled } = await read('https://jobs.example.invalid/jobs/clerk');
		const hashes = listedHashes(filled, result.diagnostics[0]!.listedValues);
		expect(hashes).toContain(sourceChangeHash(record));
		expect(hashes).not.toContain(sourceChangeHash(filled));
		expect(filled.url).toBe(record.url);
		expect(filled.title).toBe(record.title);
	});

	it('keeps the listing, and what is already saved for it, when the page fails', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('', { status: 500 }))
		);
		const url = 'https://jobs.example.invalid/jobs/clerk';
		const { record, result, filled } = await read(url);
		expect(filled).toEqual(record);
		expect(result.warnings).toHaveLength(1);

		const candidate = (dedupe: 'new' | 'update') =>
			({
				normalizedData: filled,
				sourceItemId: url,
				sourceItemUrl: url,
				sourceContentHash: 'thin',
				contentFingerprint: 'same',
				diagnostics: result.diagnostics[0],
				dedupe: { result: dedupe }
			}) as never;
		const source = { id: 'source' } as never;

		found.rows = [{ id: 'queued', status: 'pending_review', sourceContentHash: 'full' }];
		expect(await upsertImportedCandidate(source, 'batch', candidate('new'))).toMatchObject({
			id: 'queued',
			outcome: 'unchanged'
		});
		found.rows = [];
		expect(await upsertImportedCandidate(source, 'batch', candidate('update'))).toEqual({
			id: null,
			outcome: 'skipped'
		});
	});

	it('waits out a host’s crawl delay between pages', async () => {
		vi.useFakeTimers();
		const opened: number[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				opened.push(Date.now());
				return html();
			})
		);
		const urls = ['https://elk-valley.com/jobs/one', 'https://elk-valley.com/jobs/two'];
		const run = enrichNormalizedRecords(
			FULL,
			urls.map((url) => ({ fields: {}, sourceItemId: url, sourceItemUrl: url })),
			urls.map(listed)
		);
		await vi.runAllTimersAsync();
		await run;
		expect(opened[1]! - opened[0]!).toBeGreaterThanOrEqual(10_000);
	});

	it('leaves pages for a later run once the reading time is used up', async () => {
		vi.useFakeTimers();
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				vi.advanceTimersByTime(5 * 60 * 1000);
				return html();
			})
		);
		const urls = ['https://jobs.example.invalid/a', 'https://jobs.example.invalid/b'];
		const result = await enrichNormalizedRecords(
			FULL,
			urls.map((url) => ({ fields: {}, sourceItemId: url, sourceItemUrl: url })),
			urls.map(listed)
		);
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(result.records).toHaveLength(2);
		expect(result.diagnostics[1]).toMatchObject({ detailEnrichmentFailed: true });
	});

	it('starts at a later listing on another run, wraps around and keeps the order', async () => {
		vi.useFakeTimers();
		vi.mocked(Math.random).mockReturnValue(0.9);
		const opened: string[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: string | URL) => {
				opened.push(String(input));
				vi.advanceTimersByTime(3 * 60 * 1000);
				return html();
			})
		);
		const urls = ['a', 'b', 'c'].map((name) => `https://jobs.example.invalid/${name}`);
		const result = await enrichNormalizedRecords(
			FULL,
			urls.map((url) => ({ fields: {}, sourceItemId: url, sourceItemUrl: url })),
			urls.map(listed)
		);
		expect(opened).toEqual([urls[2], urls[0]]);
		expect(result.records.map((record) => record.url)).toEqual(urls);
		expect(result.records.map((record) => Boolean(record.description))).toEqual([
			true,
			false,
			true
		]);
		expect(result.fieldProvenance.map((fields) => 'description' in fields)).toEqual([
			true,
			false,
			true
		]);
		expect(result.diagnostics.map((item) => Boolean(item.detailEnrichmentFailed))).toEqual([
			false,
			true,
			false
		]);
		expect(result.urlRoles.map((roles) => Object.keys(roles).length > 0)).toEqual([
			false,
			true,
			false
		]);
		expect(result.imageCandidates).toEqual([[], [], []]);
	});
});
