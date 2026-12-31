import { afterEach, expect, it, vi } from 'vitest';
import { grantsGovApiAdapter } from '../src/lib/server/ingestion/adapters/grants-gov-api';
import { icalGenericAdapter } from '../src/lib/server/ingestion/adapters/ical-generic';
import { rssGenericAdapter } from '../src/lib/server/ingestion/adapters/rss-generic';
import { cleanText, statedJobType, statesRolling } from '../src/lib/server/ingestion/shared';
import type { SourceRecord } from '../src/lib/server/ingestion/types';

vi.mock('node:dns/promises', () => {
	const lookup = async () => [{ address: '93.184.215.14', family: 4 }];
	return { lookup, default: { lookup } };
});
afterEach(() => vi.unstubAllGlobals());

it('reads grant details and reports a failed detail request with the search hit intact', async () => {
	const url = 'https://api.grants.gov/v1/api/search2';
	const config = { items_path: 'data.oppHits' };
	const fetchMock = vi.fn(async (request: string, options: RequestInit) => {
		if (request === url)
			return Response.json({
				data: {
					oppHits: [
						{ id: '1', title: 'Arts' },
						{ id: '2', title: 'Water' }
					]
				}
			});
		expect(request).toBe('https://api.grants.gov/v1/api/fetchOpportunity');
		expect(options.method).toBe('POST');
		return JSON.parse(String(options.body)).opportunityId === 1
			? Response.json({
					errorcode: 0,
					data: {
						synopsis: {
							synopsisDesc: '<p>Arts funding</p>',
							applicantEligibilityDesc: 'Tribes',
							awardFloor: 0,
							awardCeiling: '15000',
							estimatedTotalProgramFunding: 'none',
							responseDate: '07/01/2027',
							responseDateDesc: 'Submit by noon'
						}
					}
				})
			: new Response(null, { status: 503 });
	});
	vi.stubGlobal('fetch', fetchMock);
	const result = await grantsGovApiAdapter.fetch({
		fetchUrl: url,
		adapterConfig: config
	} as SourceRecord);
	expect(result.success).toBe(true);
	expect(fetchMock).toHaveBeenCalledTimes(3);
	const parsed = await grantsGovApiAdapter.parse(result.rawContent!, config);
	expect(parsed.success).toBe(true);
	expect(parsed.errors).toEqual([
		expect.objectContaining({ itemIndex: 1, message: expect.stringContaining('503') })
	]);
	const { records } = await grantsGovApiAdapter.normalize(parsed.items, 'funding', config);
	expect(records[0]).toMatchObject({
		description: 'Arts funding Submit by noon',
		eligibility: 'Tribes',
		amount_min: null,
		amount_max: 15000,
		amount_description: null,
		deadline: expect.stringContaining('2027-07-01')
	});
	expect(records[1]).toMatchObject({ title: 'Water', description: null, is_rolling: false });
});

it.each([
	['Applications are not accepted on a rolling basis.', false],
	['Proposals will never be reviewed on a rolling basis.', false],
	['Applications are accepted on a continuing basis.', true],
	['There is no deadline for applications.', true],
	['The committee set no deadline for its report.', false]
])('reads rolling deadline prose %j', (prose, expected) => {
	expect(statesRolling([], [prose])).toBe(expected);
});

it.each([
	['F/T', [], 'full_time'],
	['', ['P/T'], 'part_time'],
	['F/T or P/T', [], null],
	['', ['Careers'], null]
])('reads the stated employment type from %j and %j', (label, categories, expected) => {
	expect(statedJobType(label, categories)).toBe(expected);
});

it('decodes feed text and identifiers once and removes the WordPress footer', async () => {
	const result = await rssGenericAdapter.parse(
		'<rss><channel><title>Arts &#038; Crafts</title><item>' +
			'<title>Arts &amp;#038; Crafts &#x21;</title>' +
			'<guid>https://example.org/?post_type=job_listing&#038;p=123</guid>' +
			'<link>https://example.org/?post_type=job_listing&#x26;p=123</link>' +
			'<category>Arts &#038; Crafts</category>' +
			'<description><![CDATA[<p>Read &amp;#038; apply.</p><p>The post <a>Arts</a> appeared first on <a>Board</a>.</p>]]></description>' +
			'</item></channel></rss>',
		{}
	);
	const item = result.items[0]!;
	const url = 'https://example.org/?post_type=job_listing&p=123';
	expect(item).toMatchObject({
		sourceItemId: url,
		sourceItemUrl: url,
		fields: {
			title: 'Arts &#038; Crafts !',
			categories: ['Arts & Crafts'],
			feed_title: 'Arts & Crafts'
		}
	});
	const { records } = await rssGenericAdapter.normalize(result.items, 'jobs', {});
	expect(records[0]?.description).toBe('Read &#038; apply.');
});

it('drops script and style contents from listing text', () => {
	expect(
		cleanText('<p>Before</p><script>ignored()</script><STYLE>.hidden {}</STYLE><p>After</p>')
	).toBe('Before After');
});

it('decodes calendar categories', async () => {
	const result = await icalGenericAdapter.parse(
		'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTART:20270701T120000Z\r\nCATEGORIES:Arts &#x26; Crafts\r\nEND:VEVENT\r\nEND:VCALENDAR',
		{}
	);
	expect(result.items[0]?.fields.categories).toEqual(['Arts & Crafts']);
});

it('accepts an empty calendar and rejects non-calendar text', async () => {
	expect(
		await icalGenericAdapter.parse('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR', {})
	).toMatchObject({
		success: true,
		totalFound: 0
	});
	expect(await icalGenericAdapter.parse('<p>Missing BEGIN:VCALENDAR marker</p>', {})).toMatchObject(
		{
			success: false
		}
	);
});
