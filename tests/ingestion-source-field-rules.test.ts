import { afterEach, expect, it, vi } from 'vitest';
import { htmlSelectorAdapter } from '../src/lib/server/ingestion/adapters/html-selector';
import { icalGenericAdapter } from '../src/lib/server/ingestion/adapters/ical-generic';
import { rssGenericAdapter } from '../src/lib/server/ingestion/adapters/rss-generic';
import { enrichNormalizedRecords } from '../src/lib/server/ingestion/detail-enrichment';

vi.mock('node:dns/promises', () => {
	const lookup = async () => [{ address: '93.184.215.14', family: 4 }];
	return { lookup, default: { lookup } };
});
afterEach(() => vi.unstubAllGlobals());

it('extracts named HTML fields, leaving unmatched values empty', async () => {
	const config = {
		itemSelector: 'article',
		fieldRules: {
			title: { selector: 'h2', transform: 'strip_html' },
			location_name: { selector: '.place', pattern: '^Venue: ([^,]+)' },
			location_state: { selector: '.place', pattern: ', (\\w+)$' },
			date: { selector: '.start' },
			end_date: { selector: '.end' }
		}
	};
	const parsed = await htmlSelectorAdapter.parse(
		`<article><h2>Open&#xfeff; House</h2><p class="place">Venue: Dayton, Ohio</p>
			<p class="start">2100-04-02</p><p class="end">2100-04-04</p></article>
		 <article><h2>Workshop</h2><p class="place">Venue details pending</p>
			<p class="start">2100-04-02</p><p class="end">2100-04-01</p></article>`,
		config
	);
	expect(
		(await htmlSelectorAdapter.normalize(parsed.items, 'events', config)).records
	).toMatchObject([
		{
			title: 'Open House',
			location_name: 'Dayton',
			location_state: 'OH',
			end_date: '2100-04-04T00:00:00.000Z',
			is_all_day: true
		},
		{ location_name: null, location_state: null, end_date: null }
	]);
});

it('reads a stated directory city and state together', async () => {
	const config = {
		itemSelector: 'article',
		fieldRules: { title: { selector: 'h2' }, city_state: { selector: '.place' } }
	};
	const parsed = await htmlSelectorAdapter.parse(
		'<article><h2>Example growers</h2><p class="place">Dayton, Ohio</p></article>',
		config
	);
	expect(
		(await htmlSelectorAdapter.normalize(parsed.items, 'red_pages', config)).records
	).toMatchObject([{ city: 'Dayton', state: 'OH' }]);
});

it('respects explicit funding status and ignores rolling language in unrelated prose', async () => {
	const config = {
		itemSelector: 'article',
		fieldRules: {
			title: { selector: 'h2' },
			deadline: { selector: 'time' },
			status: { selector: '.status' },
			description: { selector: '.summary' }
		}
	};
	const parsed = await htmlSelectorAdapter.parse(
		`<article><h2>Equipment</h2><time>2100-12-31</time><p class="status">Available year-round</p></article>
		 <article><h2>Buildings</h2><p class="status">Deadline passed</p></article>
		 <article><h2>Trails</h2><time>2100-12-31</time><p class="summary">Supports ongoing repairs.</p></article>`,
		config
	);
	expect(
		(await htmlSelectorAdapter.normalize(parsed.items, 'funding', config)).records
	).toMatchObject([
		{ deadline: null, is_rolling: true },
		{ deadline: null, status: 'closed', is_rolling: false },
		{ deadline: '2100-12-31T00:00:00.000Z', status: 'open', is_rolling: false }
	]);
});

it('reads a selected funding deadline from a detail page', async () => {
	const config = {
		itemSelector: 'article',
		baseUrl: 'https://example.org',
		fieldRules: { title: { selector: 'h2' }, url: { selector: 'a', extract: 'href' } },
		detailEnrichment: { enabled: true, selectors: { deadline: '.due' } }
	};
	const parsed = await htmlSelectorAdapter.parse(
		'<article><h2>Equipment</h2><a href="/grant">Details</a></article>',
		config
	);
	const { records } = await htmlSelectorAdapter.normalize(parsed.items, 'funding', config);
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => new Response('<p class="due">Apply by April 2, 2005.</p>'))
	);
	const result = await enrichNormalizedRecords(config, parsed.items, records);
	expect(result.records).toMatchObject([
		{ deadline: '2005-04-02T00:00:00.000Z', status: 'closed' }
	]);
});

it('reads a fully spelled state in a calendar venue', async () => {
	const input = [
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'BEGIN:VEVENT',
		'UID:forum',
		'SUMMARY:Public Forum',
		'DTSTART:21000402T200000Z',
		'LOCATION:Market Hall\\, Dayton\\, Ohio\\, 45402\\, United States',
		'END:VEVENT',
		'END:VCALENDAR'
	].join('\r\n');
	const parsed = await icalGenericAdapter.parse(input, {});
	expect((await icalGenericAdapter.normalize(parsed.items, 'events', {})).records).toMatchObject([
		{ location_city: 'Dayton', location_state: 'OH', location_zip: '45402' }
	]);
});

it('reads the selected part of a feed description', async () => {
	const config = { descriptionSelector: '.summary' };
	const parsed = await rssGenericAdapter.parse(
		`<rss version="2.0"><channel><title>Example</title>
		  <item><title>Guide</title><description><![CDATA[<span>Posted by staff</span>
		    <div class="summary">A short guide to growing beans.</div>]]></description></item>
		  <item><title>Worksheet</title><description><![CDATA[<span>Posted by staff</span>]]></description></item>
		</channel></rss>`,
		config
	);
	expect(
		(await rssGenericAdapter.normalize(parsed.items, 'toolbox', config)).records
	).toMatchObject([{ description: 'A short guide to growing beans.' }, { description: null }]);
});
