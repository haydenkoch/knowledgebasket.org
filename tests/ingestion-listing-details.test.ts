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

it('reads grant details, retries failures, and requests details only for included hits', async () => {
	const url = 'https://api.grants.gov/v1/api/search2';
	const config = {
		items_path: 'data.oppHits',
		exclude_agencies: ['EX'],
		native_title_agencies: ['NT']
	};
	const requests: number[] = [];
	const fetchMock = vi.fn(async (request: string, options: RequestInit) => {
		if (request === url)
			return Response.json({
				data: {
					oppHits: [
						{ id: '1', title: 'Arts', closeDate: '01/11/2027' },
						{ id: '2', title: 'Tribal Water', agencyCode: 'NT-W' },
						{ id: '3', title: 'Libraries' },
						{ id: '4', title: 'Research', closeDate: '01/11/2027', oppStatus: 'forecasted' },
						{ id: '5', title: 'Tribal Farming', agencyCode: 'EX-A' },
						{ id: '6', title: 'History', agencyCode: 'NT-A' }
					]
				}
			});
		expect(request).toBe('https://api.grants.gov/v1/api/fetchOpportunity');
		expect(options.method).toBe('POST');
		const id = JSON.parse(String(options.body)).opportunityId as number;
		requests.push(id);
		if (id === 3 || (id === 2 && requests.filter((value) => value === 2).length === 1))
			return new Response(null, { status: 503 });
		if (id === 4)
			return Response.json({
				errorcode: 0,
				data: {
					forecast: {
						forecastDesc: 'Applications are accepted on a rolling basis.',
						applicantEligibilityDesc: 'Tribes',
						estApplicationResponseDate: 'Jan 11, 2027 12:00:00 AM EST'
					}
				}
			});
		return Response.json({
			errorcode: 0,
			data: {
				synopsis: {
					synopsisDesc: '<p>Program funding</p>',
					applicantEligibilityDesc: 'Tribes',
					awardFloor: '0',
					awardCeiling: id === 1 ? '3500000' : 'none',
					estimatedFunding: id === 1 ? '1700000' : 'none',
					estimatedFundingFormatted: id === 1 ? '1,700,000' : '',
					responseDate: 'Jan 12, 2027 12:00:00 AM EST',
					responseDateStr: '2027-01-12-00-00-00',
					responseDateDesc: id === 1 ? 'Submit by noon' : ' '
				}
			}
		});
	});
	vi.stubGlobal('fetch', fetchMock);
	const result = await grantsGovApiAdapter.fetch({
		fetchUrl: url,
		adapterConfig: config
	} as SourceRecord);
	expect(result.success).toBe(true);
	expect(requests.sort()).toEqual([1, 2, 2, 3, 3, 4]);
	const parsed = await grantsGovApiAdapter.parse(result.rawContent!, config);
	expect(parsed.success).toBe(true);
	expect(parsed.errors).toEqual([
		expect.objectContaining({ itemIndex: 2, message: expect.stringContaining('503') })
	]);
	const { records } = await grantsGovApiAdapter.normalize(parsed.items, 'funding', config);
	expect(records).toMatchObject([
		{
			title: 'Arts',
			description: 'Program funding\n\nDeadline note: Submit by noon',
			eligibility: 'Tribes',
			amount_min: null,
			amount_max: 3500000,
			amount_description: '1,700,000',
			deadline: '2027-01-11T00:00:00.000Z'
		},
		{
			title: 'Tribal Water',
			description: 'Program funding',
			amount_max: null,
			amount_description: null,
			deadline: '2027-01-12T00:00:00.000Z'
		},
		{
			title: 'Research',
			amount_min: null,
			amount_max: null,
			deadline: null,
			is_rolling: false,
			status: 'upcoming'
		}
	]);
});

it.each([
	['There is no fee and applications are accepted on a rolling basis', true],
	['No match is required, applications are reviewed on a rolling basis', true],
	['Applications are no longer reviewed on a rolling basis.', false],
	['There is no rolling deadline.', false],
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

it('keeps earlier mentions of the post when removing the WordPress footer', async () => {
	const result = await rssGenericAdapter.parse(
		'<rss><channel><item><description>The post requires travel. Apply by May. The post Clerk appeared first on Board.</description></item></channel></rss>',
		{}
	);
	expect(result.items[0]?.fields.description).toBe('The post requires travel. Apply by May.');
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

it('removes escaped markup from titles and mapped text fields', async () => {
	const result = await rssGenericAdapter.parse(
		'<feed><entry><title type="html">&lt;b&gt;Tribal grant&lt;/b&gt;</title>' +
			'<venue>&lt;i&gt;Arts &amp;#038; Crafts&lt;/i&gt;</venue></entry></feed>',
		{ fieldMap: { location: 'venue' } }
	);
	expect(result.items[0]?.fields).toMatchObject({
		title: 'Tribal grant',
		location: 'Arts &#038; Crafts'
	});
});

it('uses the search hit status when grant details contain both a synopsis and a forecast', async () => {
	const url = 'https://api.grants.gov/v1/api/search2';
	const closeDate = '01/11/2027';
	vi.stubGlobal('fetch', (request: string, options: RequestInit) => {
		if (request === url)
			return Response.json({
				oppHits: [
					{ id: '1', oppStatus: 'posted', closeDate },
					{ id: '2', oppStatus: 'forecasted', closeDate },
					{ id: '3', closeDate },
					{ id: '4', closeDate }
				]
			});
		const id = JSON.parse(String(options.body)).opportunityId;
		return Response.json({
			errorcode: 0,
			data: {
				synopsis: id === 4 ? undefined : { synopsisDesc: 'Program funding' },
				forecast: { forecastDesc: 'Estimated program funding' }
			}
		});
	});
	const result = await grantsGovApiAdapter.fetch({
		fetchUrl: url,
		adapterConfig: {}
	} as SourceRecord);
	const parsed = await grantsGovApiAdapter.parse(result.rawContent!, {});
	const { records } = await grantsGovApiAdapter.normalize(parsed.items, 'funding', {});
	expect(records).toMatchObject([
		{ status: 'open', deadline: '2027-01-11T00:00:00.000Z' },
		{ status: 'upcoming', deadline: null },
		{ status: 'open', deadline: '2027-01-11T00:00:00.000Z' },
		{ status: 'upcoming', deadline: null }
	]);
});
