import { afterEach, expect, it, vi } from 'vitest';

vi.mock('node:dns/promises', () => ({
	lookup: async () => [{ address: '93.184.215.14', family: 4 }]
}));

import { apiJsonAdapter } from '../src/lib/server/ingestion/adapters/api-json';
import { htmlSelectorAdapter } from '../src/lib/server/ingestion/adapters/html-selector';
import { icalGenericAdapter } from '../src/lib/server/ingestion/adapters/ical-generic';
import { rssGenericAdapter } from '../src/lib/server/ingestion/adapters/rss-generic';
import {
	compositeKey,
	contentFingerprint,
	sourceChangeHash
} from '../src/lib/server/ingestion/dedupe';
import { normalizeAligned } from '../src/lib/server/ingestion/pipeline';
import { sha256 } from '../src/lib/server/ingestion/shared';
import type {
	AdapterConfig,
	Coil,
	IngestionAdapter,
	NormalizedRecord,
	SourceRecord
} from '../src/lib/server/ingestion/types';
import { applyFixedValues, validateSourceConfig } from '../src/lib/server/ingestion/validation';

const site = 'https://list.example.invalid';
const source = (
	adapterType: IngestionAdapter['adapterType'],
	coil: Coil,
	adapterConfig: AdapterConfig
) =>
	({ adapterType, coils: [coil], adapterConfig, sourceUrl: site, slug: 'sample' }) as SourceRecord;

const reply = (body: string) =>
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => new Response(body))
	);
afterEach(() => vi.unstubAllGlobals());

async function read(
	adapter: IngestionAdapter,
	raw: string,
	coil: Coil,
	config: AdapterConfig = {}
) {
	reply(raw);
	const fetched = await adapter.fetch(source(adapter.adapterType, coil, config));
	expect(fetched.success, fetched.errorMessage ?? undefined).toBe(true);
	const parsed = await adapter.parse(fetched.rawContent!, config);
	expect(parsed.errors).toEqual([]);
	const { result } = await normalizeAligned(adapter, parsed.items, coil, config);
	expect(result.errors).toEqual([]);
	return { fetched, parsed, records: result.records };
}

const rules = (...names: string[]) =>
	Object.fromEntries(names.map((name) => [name, { selector: '.' + name }]));

it('applies fixed values before matching and keeps stated places', async () => {
	const config = {
		itemSelector: 'article',
		defaultState: 'CA',
		fieldRules: rules('title', 'employer', 'location', 'type'),
		fixedValues: { organization_name: 'Sample employer', location_state: 'CA', publisher: 'Unused' }
	};
	const { records } = await read(
		htmlSelectorAdapter,
		[
			'<article><b class="title">Analyst</b><i class="employer">Board</i><i class="location">Reno, NV</i></article>',
			'<article><b class="title">Analyst</b><i class="type">Remote</i></article>'
		].join(''),
		'jobs',
		config
	);
	expect(records).toMatchObject([
		{ organization_name: 'Sample employer', location_state: 'NV' },
		{ organization_name: 'Sample employer', location_state: null, is_remote: true }
	]);
	expect(records[0]).not.toHaveProperty('publisher');
	expect(compositeKey(records[0]).raw).toBe('analyst|sample employer|nv');
	expect(validateSourceConfig(source('html_selector', 'jobs', config)).valid).toBe(true);
});

it.each([{ typo: 'x' }, { region: 3 }, { resource_type: 'course' }, { organization_type: 'team' }])(
	'rejects invalid fixed values on calendar sources',
	(fixedValues) =>
		expect(validateSourceConfig(source('ical_generic', 'events', { fixedValues })).valid).toBe(
			false
		)
);

it.each<[string, number | null, number | null, string | null, boolean]>([
	['Full-Time Regular - $30.12 Hourly', 30.12, null, 'hourly', true],
	['$25.00 - $31.50 Hourly', 25, 31.5, 'hourly', true],
	['Starting at $25 hourly', 25, null, 'hourly', true],
	['From $25 hourly', 25, null, 'hourly', true],
	...[
		'Up to $85,000 annually',
		'Maximum $40 hourly',
		'$40/hr max',
		'no more than $40 hourly',
		'under $40 hourly',
		'less than $40 hourly',
		'$2,000 sign-on bonus, paid monthly',
		'$2,000 stipend, paid monthly',
		'$2,000 incentive, paid monthly',
		'$2,000 allowance, paid monthly',
		'$2,000 relocation payment, paid monthly',
		'$2,000 differential, paid monthly'
	].map((pay): [string, null, null, null, boolean] => [pay, null, null, null, true]),
	['$68,000 - $85,000 Annually', 68000, 85000, 'annual', true],
	['$68K - $85K Annually', 68000, 85000, 'annual', true],
	['$25.00 - 31.50 Hourly', 25, 31.5, 'hourly', true],
	['$25/hr to $31/hr', 25, 31, 'hourly', true],
	['$25/hr – $31/hr', 25, 31, 'hourly', true],
	['$25/hr — $31/hr', 25, 31, 'hourly', true],
	['$28/hr plus $2,000 sign-on bonus', null, null, null, true],
	['$25 - $31 Hourly plus a 2000 sign-on bonus', null, null, null, true],
	['$3,000 Monthly', 3000, null, 'monthly', true],
	...[
		'Weekly',
		'Bi-Weekly',
		'Twice-monthly',
		'Every-two-weeks',
		'Daily',
		'Bi-Monthly',
		'Semi-Monthly',
		'Semi-Annual',
		'Bi-Annual'
	].map((unit): [string, null, null, null, boolean] => ['$25 ' + unit, null, null, null, true]),
	['$31.50 - $25 Hourly', null, null, null, true],
	['$0 Hourly', null, null, null, false],
	['-$25 Hourly', null, null, null, true],
	['$1e3 Monthly', null, null, null, true],
	['DOE', null, null, null, false],
	['Full Time', null, null, null, false]
])('reads stated job pay (case %#)', async (pay, min, max, period, hasWording) => {
	const { records } = await read(
		htmlSelectorAdapter,
		'<article><b class="title">Analyst</b><b class="type">' +
			pay +
			'</b><i class="location">Reno, NV (Hybrid)</i><i class="organization">Sample</i><i class="department">Finance</i><i class="deadline">Open until filled</i></article>',
		'jobs',
		{
			defaultState: 'CA',
			fieldRules: rules('title', 'type', 'department', 'deadline', 'location', 'organization')
		}
	);
	expect(records[0]).toMatchObject({
		organization_name: 'Sample',
		department: 'Finance',
		location_state: 'NV',
		is_hybrid: true,
		is_remote: false,
		closing_date: null,
		salary_min: min,
		salary_max: max,
		salary_period: period,
		salary_description: hasWording ? pay : null
	});
	if (pay.startsWith('Full-Time')) expect(records[0]).toHaveProperty('job_type', 'full_time');
});

it('reads feed items, namespaces and CDATA as text', async () => {
	const { parsed } = await read(
		htmlSelectorAdapter,
		'<?xml version="1.0"?><rss><channel><link href="/"/>' +
			'<item><title>Analyst</title><link>/analyst</link><guid>https://list.example.invalid/analyst?a=1&amp;b=2&amp;amp;c=3</guid>' +
			'<description><![CDATA[<item>Literal markup</item>]]></description><pubDate>March 17, 2027</pubDate>' +
			'<jobListing:jobType>Full Time</jobListing:jobType><job_listing:company>Sample</job_listing:company></item>' +
			'<item><title>Clerk</title><link>/clerk</link></item></channel></rss>',
		'jobs',
		{
			baseUrl: site,
			itemSelector: 'item',
			fieldRules: {
				title: { selector: 'title' },
				id: { selector: 'guid' },
				url: { selector: 'link' },
				description: { selector: 'description' },
				date: { selector: 'pubdate' },
				type: { selector: 'joblisting\\:jobtype' },
				organization: { selector: 'job_listing\\:company' }
			}
		}
	);
	expect(parsed.totalFound).toBe(2);
	expect(parsed.items[0]).toMatchObject({
		sourceItemId: site + '/analyst?a=1&b=2&amp;c=3',
		sourceItemUrl: site + '/analyst',
		fields: {
			title: 'Analyst',
			description: '<item>Literal markup</item>',
			date: 'March 17, 2027',
			type: 'Full Time',
			organization: 'Sample'
		}
	});
});

it('reads feed CDATA after a byte order mark', async () => {
	const { items } = await htmlSelectorAdapter.parse(
		'\uFEFF<?xml version="1.0"?><rss><channel><item><title><![CDATA[Analyst]]></title></item></channel></rss>',
		{ itemSelector: 'item', fieldRules: { title: { selector: 'title' } } }
	);
	expect(items[0]?.fields.title).toBe('Analyst');
});

it.each(['<html xmlns="http://www.w3.org/1999/xhtml">', '<!DOCTYPE HTML>'])(
	'keeps HTML parsing after an XML declaration before %s',
	async (root) => {
		const { parsed } = await read(
			htmlSelectorAdapter,
			'<?xml version="1.0"?>' +
				root +
				'<body><article><h2>Analyst</h2><description><![CDATA[Listing prose]]></description>' +
				'<link rel="alternate" href="/metadata" /></article></body>' +
				(root.startsWith('<html') ? '</html>' : ''),
			'jobs',
			{
				fieldRules: {
					title: { selector: 'h2' },
					description: { selector: 'description' },
					metadata: { selector: 'link', extract: 'href' }
				}
			}
		);
		expect(parsed.items[0]?.fields).toMatchObject({
			title: 'Analyst',
			description: '',
			metadata: '/metadata'
		});
	}
);

it.each([
	['We offer ongoing support.', null, false],
	['Ongoing until funds expended', null, true],
	['Open until 5:00 PM (PST) on March 17, 2027.', '2027-03-17T00:00:00.000Z', false],
	['Deadline December 31, 2026', '2026-12-31T00:00:00.000Z', false]
])('reads funding deadline prose %s', async (text, deadline, isRolling) => {
	const { records } = await read(
		htmlSelectorAdapter,
		'<article><b class="title">Grant</b><i class="deadline">' + text + '</i></article>',
		'funding',
		{
			fieldRules: { ...rules('title'), deadline: { selector: '.deadline', transform: 'find_date' } }
		}
	);
	expect(records[0]).toMatchObject({ deadline, is_rolling: isRolling });
});

it('reads prose deadlines, rolling applications and dates across months', async () => {
	const dates = ['March 17, 2027', 'Mar. 17, 2027', '3/17/2027', '2027-03-17', 'March 17', 'later'];
	const { records, parsed } = await read(
		htmlSelectorAdapter,
		dates
			.map(
				(date) =>
					'<article><b class="title">Grant</b><i class="rolling">Applications are accepted on a rolling basis</i><i class="deadline">Due by 5:00 p.m. on ' +
					date +
					'.</i></article>'
			)
			.join(''),
		'funding',
		{
			fieldRules: {
				...rules('title', 'rolling'),
				deadline: { selector: '.deadline', transform: 'find_date' }
			}
		}
	);
	expect(parsed.items.map(({ fields }) => fields.deadline)).toEqual([
		...Array(4).fill('2027-03-17'),
		null,
		null
	]);
	expect(records.map((record) => record.coil === 'funding' && record.is_rolling)).toEqual([
		false,
		false,
		false,
		false,
		true,
		true
	]);
	const events = await read(
		htmlSelectorAdapter,
		'<article><h2>Gathering</h2><time>Feb 28 – Mar 2, 2027</time></article>',
		'events'
	);
	expect(events.records[0]).toMatchObject({
		start_date: '2027-02-28T00:00:00.000Z',
		is_all_day: true
	});
});

it('keeps mapped job values and encodes URL template parts', async () => {
	const config = {
		items_path: 'result',
		fieldMap: {
			id: 'id',
			title: 'jobOpeningName',
			department: 'customFieldGroup.stringFields[0].stringValue',
			location: '{location.city}, {location.state}',
			url: site + '/careers/{id}',
			pay_min: 'payGradeRange.minimumRate.amountValue',
			pay_max: 'maximum',
			pay_period: 'unit'
		}
	};
	const { fetched, parsed, records } = await read(
		apiJsonAdapter,
		JSON.stringify({
			result: [
				{
					id: 'a/b ?#',
					jobOpeningName: 'Analyst',
					location: { state: 'NV' },
					extra: 'unused',
					customFieldGroup: { stringFields: [{ stringValue: 'Finance' }] },
					payGradeRange: { minimumRate: { amountValue: 25 } },
					maximum: 31.5,
					unit: 'Hour'
				},
				{
					jobOpeningName: 'Clerk',
					location: { city: 'Reno' },
					payGradeRange: { minimumRate: { amountValue: '$25 to $31' } },
					maximum: '$31,50',
					unit: 'Hour'
				}
			]
		}),
		'jobs',
		config
	);
	expect(JSON.parse(fetched.rawContent!).items[0]).toEqual({
		id: 'a/b ?#',
		title: 'Analyst',
		department: 'Finance',
		location: 'NV',
		url: site + '/careers/a%2Fb%20%3F%23',
		pay_min: 25,
		pay_max: 31.5,
		pay_period: 'Hour'
	});
	expect(parsed.items[0]).toMatchObject({
		sourceItemId: 'a/b ?#',
		sourceItemUrl: site + '/careers/a%2Fb%20%3F%23'
	});
	expect(records[0]).toMatchObject({
		location_state: 'NV',
		department: 'Finance',
		salary_min: 25,
		salary_max: 31.5,
		salary_period: 'hourly'
	});
	expect(records[1]).toMatchObject({
		url: null,
		location_city: 'Reno',
		salary_min: null,
		salary_max: null,
		salary_period: null,
		salary_description: '$25 to $31 - $31,50 Hour'
	});
	expect(validateSourceConfig(source('api_json', 'jobs', config)).valid).toBe(true);
	const direct = await read(
		apiJsonAdapter,
		'{"items":[{"id":7,"title":"Clerk","url":"ftp://sample.invalid/a"}]}',
		'jobs',
		{ fieldMap: { id: 'id', title: 'title', url: 'url' } }
	);
	expect(direct.parsed.items[0]).toMatchObject({
		sourceItemId: '7',
		sourceItemUrl: null,
		fields: { url: null }
	});
});

it.each([
	undefined,
	{ title: 'name' },
	{ title: 'name', url: '{id' },
	{ title: 'name', url: 'url', extra: 'extra' }
])('rejects invalid JSON job maps', (fieldMap) =>
	expect(validateSourceConfig(source('api_json', 'jobs', { fieldMap })).valid).toBe(false)
);

it('distinguishes failed JSON replies from empty lists', async () => {
	const funding = source('api_json', 'funding', { items_path: 'result.items' });
	for (const body of ['null', '{}', '{"result":{"items":{}}}']) {
		reply(body);
		expect(await apiJsonAdapter.fetch(funding)).toMatchObject({
			success: false,
			errorMessage: expect.stringContaining('result.items')
		});
	}
	reply('{"result":{"items":[]}}');
	expect(await apiJsonAdapter.fetch(funding)).toMatchObject({ success: true });
	reply('{"error":{"code":400,"message":"Invalid query"}}');
	expect(await apiJsonAdapter.fetch({ ...funding, slug: 'bia-tribal-leaders' })).toMatchObject({
		success: false,
		errorMessage: 'Invalid query',
		rawContent: null,
		contentHash: null
	});
});

const calendar = (description: string, url?: string) =>
	[
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'BEGIN:VEVENT',
		'UID:sample-1',
		'DTSTART;VALUE=DATE:20270317',
		'SUMMARY:Gathering',
		'DESCRIPTION:' + description,
		...(url ? ['URL:' + url] : []),
		'END:VEVENT',
		'END:VCALENDAR'
	].join('\r\n');

it('uses link-only calendar descriptions when the event has no URL', async () => {
	const link = site + '/event';
	const event = await read(icalGenericAdapter, calendar(link), 'events');
	expect(event.parsed.items[0]).toMatchObject({ sourceItemId: 'sample-1', sourceItemUrl: link });
	expect(event.records[0]).toMatchObject({ url: link, description: null });
	for (const [description, url] of [
		['Register at ' + link, undefined],
		[link, site + '/original']
	]) {
		const original = await read(icalGenericAdapter, calendar(description!, url), 'events');
		expect(original.records[0]).toMatchObject({ url: url ?? null, description });
	}
});

it('uses the link in the description when the event gives only a site path', async () => {
	const link = 'https://calendar.example.invalid/calendar.aspx?EID=7';
	const path = '/common/modules/iCalendar/iCalendar.aspx?feed=calendar&catID=14';
	const [linked] = (await read(icalGenericAdapter, calendar(' ' + link, path), 'events')).records;
	expect(linked).toMatchObject({ url: link, description: null });
	const [plain] = (await read(icalGenericAdapter, calendar('Bring a chair', path), 'events'))
		.records;
	expect(plain).toMatchObject({ url: null, description: 'Bring a chair' });
});

it('reads a calendar with no events, but not a web page or an empty reply', async () => {
	const empty = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:sample\r\nEND:VCALENDAR\r\n';
	expect((await read(icalGenericAdapter, empty, 'events')).records).toEqual([]);
	for (const body of ['<!doctype html><title>Calendar</title>', '']) {
		const parsed = await icalGenericAdapter.parse(body, {});
		expect(parsed.success).toBe(false);
	}
});

it('fills an empty place on a directory entry from the fixed location', () => {
	const config = { fixedValues: { location_city: 'Example', location_state: 'California' } };
	const entry = { coil: 'red_pages', title: 'Sample', city: null, state: '' };
	const fill = (record: object) => applyFixedValues(record as NormalizedRecord, config);
	expect(fill(entry)).toEqual({ ...entry, city: 'Example', state: 'CA' });
	expect(fill({ ...entry, city: 'Reno', state: 'NV' })).toMatchObject({
		city: 'Reno',
		state: 'NV'
	});
	// Remote work with no stated place is not given one.
	const job = { coil: 'jobs', location_city: null, location_state: null, is_remote: true };
	expect(fill(job)).toEqual(job);
});

it.each(['office closed', [''], ['  '], [3], {}, null])('rejects skipTitles %j', (skipTitles) =>
	expect(validateSourceConfig(source('ical_generic', 'events', { skipTitles })).errors).toEqual([
		'skipTitles must be a list of texts, none of them empty.'
	])
);

it('accepts a skipTitles list', () =>
	expect(
		validateSourceConfig(source('ical_generic', 'events', { skipTitles: ['office closed'] })).valid
	).toBe(true));

it('keeps the existing readers’ items, records, ids and hashes', async () => {
	const results = [
		await read(
			htmlSelectorAdapter,
			'<article><h2>Analyst</h2><a href="' +
				site +
				'/job">Read</a><i class="location">Remote</i></article>',
			'jobs',
			{ defaultEmployer: 'Sample', defaultState: 'CA' }
		),
		await read(
			apiJsonAdapter,
			'{"items":[{"id":7,"title":"Grant","amount_max":"$10k"}]}',
			'funding'
		),
		await read(
			rssGenericAdapter,
			'<rss><channel><title>Sample</title><item><title>Grant</title><guid>grant-7</guid><description>Help for artists</description></item></channel></rss>',
			'funding'
		),
		await read(icalGenericAdapter, calendar('Gather with neighbors.'), 'events')
	];
	expect(
		results.map(({ fetched, parsed, records }) =>
			sha256(
				JSON.stringify([
					fetched.contentHash,
					parsed.items,
					records,
					records.map((record) => [
						sourceChangeHash(record),
						contentFingerprint(record),
						compositeKey(record)
					])
				])
			)
		)
	).toMatchInlineSnapshot(`
		[
		  "6990cb58fa7db23e12050a477075957ab2fe6a354d71edf450133d4e70a08b19",
		  "6e3899e78235624f6f8d63db90636e68428ea9b8ab6c83c67e0c680c26253421",
		  "5ada7108a07057b45d4e3e848356887c62c697dcb1aab87b6ee97c126a987637",
		  "28932c702fe0477b617eb55ab71f7befefbb803ba49d1532424aacea7836ea17",
		]
	`);
});
