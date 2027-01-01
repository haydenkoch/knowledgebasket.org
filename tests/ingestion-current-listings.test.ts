import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Nothing here leaves the process: hosts resolve to a public address and fetch is replaced.
const lookup = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({ lookup, default: { lookup } }));

import { adapterRegistry } from '../src/lib/server/ingestion/registry';
import { fetchText, jobLocation } from '../src/lib/server/ingestion/shared';
import type {
	NormalizedFunding,
	NormalizedJob,
	SourceRecord
} from '../src/lib/server/ingestion/types';

// Trimmed copies of what each site returned on December 31, 2026, read with the settings we seed.
const fixture = (name: string) => readFileSync(`tests/fixtures/ingestion/${name}`, 'utf8');
const seeds = JSON.parse(readFileSync('source-ops/data/coil-sources.json', 'utf8')) as Record<
	string,
	never
>[];
const seed = (slug: string) =>
	seeds.find((entry) => entry.slug === slug) as unknown as SourceRecord;

async function read<T>(slug: string, raw: string) {
	const source = seed(slug);
	const adapter = adapterRegistry.get(source.adapterType)!;
	const parsed = await adapter.parse(raw, source.adapterConfig as never);
	const { records, errors } = await adapter.normalize(
		parsed.items,
		source.coils[0],
		source.adapterConfig as never
	);
	expect(errors).toEqual([]);
	return records as T[];
}

const jobFacts = (job: NormalizedJob) => [
	job.title,
	job.organization_name,
	job.location_city,
	job.location_state,
	job.posted_date?.slice(0, 10) ?? null,
	job.closing_date?.slice(0, 10) ?? null
];

describe('job sources give the employer, place and dates', () => {
	it.each([
		[
			'jobs-ncai-working-in-indian-country',
			'ncai-1.html',
			[
				[
					'Executive Director, Tribal Public Health and Relations',
					'WA State Department of Health',
					null,
					'WA',
					'2026-12-22',
					'2027-01-04'
				],
				[
					'Provost and Executive Vice Chancellor',
					'University of Alaska at Fairbanks',
					'Fairbanks',
					'AK',
					'2026-12-22',
					null
				]
			]
		],
		[
			'jobs-native-americans-in-philanthropy',
			'native-americans-in-philanthropy.html',
			[['Director of Development', 'Native American Connections', null, 'AZ', '2026-12-11', null]]
		],
		[
			'jobs-nnahra-open-positions',
			'nnahra.html',
			[
				['HR Manager', null, null, 'NM', '2026-12-30', null],
				['Housing Director', null, null, 'AZ', '2026-12-30', null]
			]
		],
		[
			'jobs-tribal-college-journal',
			'tribal-college-journal.html',
			[
				[
					'Executive Director of Human Resources',
					'Ilisagvik College',
					'Utqiagvik',
					'AK',
					'2026-11-30',
					null
				],
				[
					'Maintenance Supervisor',
					'Navajo Technical University',
					'Crownpoint',
					'NM',
					'2026-12-29',
					null
				]
			]
		],
		[
			'jobs-nafoa-job-board',
			'nafoa.xml',
			[
				['Fiscal Officer', 'Sherwood Valley Band of Pomo Indians', null, 'CA', '2026-12-22', null],
				[
					'Sovereign Lands and Traditional Resources Executive Director',
					'Puyallup Tribe of Indians',
					'Tacoma',
					'WA',
					'2026-12-14',
					null
				]
			]
		],
		[
			'jobs-nativehire-tribal-employment-database',
			'nativehire.xml',
			[
				[
					'Sportsbook Representative',
					'FireKeepers Casino Hotel',
					'Battle Creek',
					'MI',
					'2026-12-30',
					null
				]
			]
		],
		[
			'jobs-chapa-de-indian-health',
			'chapa-de.xml',
			[
				[
					'Part- Time Registered Dental Assistant - RDA or DA',
					'Chapa-De Indian Health',
					'Auburn',
					'CA',
					'2026-12-29',
					null
				]
			]
		],
		[
			'jobs-toiyabe-indian-health-project',
			'toiyabe.xml',
			[
				[
					'Behavioral Health SUD/MAT Nurse',
					'Toiyabe Indian Health Project',
					null,
					'CA',
					'2026-11-20',
					null
				]
			]
		]
	])('%s', async (slug, file, expected) => {
		const jobs = await read<NormalizedJob>(slug, fixture(file));
		expect(jobs.map(jobFacts)).toEqual(expected);
		for (const job of jobs) expect(job.url).toMatch(/^https:\/\//);
	});

	it('keeps the descriptions NAFOA and NativeHire send', async () => {
		const [nafoa] = await read<NormalizedJob>('jobs-nafoa-job-board', fixture('nafoa.xml'));
		const [hire] = await read<NormalizedJob>(
			'jobs-nativehire-tribal-employment-database',
			fixture('nativehire.xml')
		);
		expect(nafoa!.description).toContain('Fiscal Officer');
		expect(hire!.description).toContain('SCOPE OF POSITION');
	});

	it('ignores page data that does not line up with the cards', async () => {
		const [job] = await read<NormalizedJob>(
			'jobs-ncai-working-in-indian-country',
			fixture('ncai-1.html').replace('" Executive Director, Tribal', '"Another job, Tribal')
		);
		expect(job!.closing_date).toBeNull();
	});
});

it.each([
	['Cloquet, MN 55720', 'Cloquet', 'MN', false],
	['California', null, 'CA', false],
	['Longmont, CO or Albuquerque, NM', 'Longmont, CO or Albuquerque', 'NM', false],
	['Remote, Some Travel Required', null, null, true],
	['Remote', 'Remote', null, true],
	['Remote, CA', 'Remote', 'CA', true],
	['Remote (must live in California)', null, 'CA', true],
	['Remote - Washington, D.C.', null, 'DC', true],
	['Remote (CA or NV)', null, null, true],
	['Remote, anywhere except California', null, null, true],
	['Remote, near Kansas City', null, null, true],
	['Hybrid, 3 days in the Sacramento office', null, null, false],
	['Hybrid, 2 days a week in Eureka, CA', null, 'CA', false],
	['The position is based in West Virginia.', null, 'WV', false],
	['Must Live In Oregon', null, 'OR', false],
	['HYBRID, OR REMOTE', null, null, false],
	['IN-PERSON, 5 DAYS', null, null, false],
	['100 Main Street, Loleta, CA', 'Loleta', 'CA', false],
	['29 Palms, CA', '29 Palms', 'CA', false],
	['Truth or Consequences, NM', 'Truth or Consequences', 'NM', false],
	["Coeur d'Alene, Idaho", "Coeur d'Alene", 'ID', false],
	['ʻAiea, HI', 'ʻAiea', 'HI', false],
	['Phoenix, AZ, USA', 'Phoenix, AZ, USA', null, false],
	['Crow Agency & Lame Deer', 'Crow Agency & Lame Deer', null, false],
	['hoopa', 'hoopa', null, false],
	['', null, null, false]
])('reads the job location %j', (text, location_city, location_state, is_remote) => {
	expect(jobLocation(text)).toEqual({ location_city, location_state, is_remote });
});

describe('grant sources', () => {
	it('the Climate Guide names the funder and links to its page', async () => {
		const [first, second] = await read<NormalizedFunding>(
			'funding-tribal-climate-funding-guide',
			fixture('climate-guide.html')
		);
		expect(first).toMatchObject({
			funder_name: 'National Forest Foundation',
			funder_url: 'https://www.nationalforests.org/matching-awards-program-grants',
			application_url: 'https://www.nationalforests.org/matching-awards-program-grants',
			url: 'https://tribalclimateguide.uoregon.edu/funding/matching-awards-program'
		});
		expect(second!.funder_name).toBeNull();
	});

	it('California keeps active and forecasted tribal grants, and a forecast is not open', async () => {
		const grants = await read<NormalizedFunding>(
			'funding-california-grants-portal-tribal-eligible',
			fixture('california-grants.csv')
		);
		expect(
			grants.map((grant) => [grant.title.slice(0, 20), grant.status, grant.is_rolling])
		).toEqual([
			['Watershed Resilience', 'upcoming', false],
			['GFO-26-309 – Equitab', 'open', false],
			['Fusion Research and ', 'open', true]
		]);
		expect(grants[0]).toMatchObject({
			funder_name: 'Department of Water Resources',
			region: 'California',
			tags: ['Disadvantaged Communities', 'Environment & Water']
		});
		// 11:59 PM in California.
		expect(grants[1]!.deadline).toBe('2027-02-09T07:59:00.000Z');
	});

	it('Grants.gov drops general NIH research and grants its other source covers', async () => {
		const grants = await read<NormalizedFunding>(
			'funding-grants-gov-tribal-eligible',
			fixture('grants-gov.json')
		);
		expect(grants.map((grant) => [grant.opportunity_number, grant.status])).toEqual([
			['PAR-25-378', 'open'],
			['PIH-2600-DC-0023', 'upcoming'],
			['HHS-2027-ACF-ECD-TH-0003', 'open']
		]);
		const own = await read<NormalizedFunding>(
			'funding-grants-gov-indian-health-service',
			fixture('grants-gov.json')
		);
		expect(own.map((grant) => grant.opportunity_number)).toContain('HHS-2027-IHS-FHC-0001');
	});
});

it('sources whose robots.txt keeps us out are never due', () => {
	for (const slug of [
		'jobs-united-auburn-indian-community',
		'jobs-usajobs-indian-country-agencies'
	])
		expect(seed(slug)).toMatchObject({ ingestionMethod: 'manual_only', fetchCadence: 'manual' });
});

describe('reading further pages', () => {
	const fetchMock = vi.fn();
	const ncai = seed('jobs-ncai-working-in-indian-country');
	const adapter = adapterRegistry.get('html_selector')!;
	const page = (body: string, status = 200) => new Response(body, { status });

	beforeEach(() => {
		vi.useFakeTimers();
		fetchMock.mockReset();
		lookup.mockResolvedValue([{ address: '93.184.215.14', family: 4 }]);
		vi.stubGlobal('fetch', fetchMock);
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	async function run(source = ncai) {
		const started = Date.now();
		const reading = adapter.fetch(source);
		await vi.runAllTimersAsync();
		const result = await reading;
		return { result, urls: fetchMock.mock.calls.map(([url]) => url), took: Date.now() - started };
	}

	it('stops at a page that repeats, and pauses between requests', async () => {
		fetchMock
			.mockResolvedValueOnce(page(fixture('ncai-1.html')))
			.mockResolvedValueOnce(page(fixture('ncai-2.html')))
			.mockResolvedValueOnce(page(fixture('ncai-2.html')));
		const { result, urls, took } = await run();
		expect(urls).toEqual([
			'https://www.ncai.org/resources/job-listings',
			'https://www.ncai.org/resources/job-listings/page/2/sort/newest',
			'https://www.ncai.org/resources/job-listings/page/3/sort/newest'
		]);
		expect(took).toBeGreaterThanOrEqual(2000);

		const jobs = await read<NormalizedJob>(ncai.slug, result.rawContent!);
		expect(jobs).toHaveLength(4);
		// Each page is paired with its own data.
		expect(jobs.map((job) => job.closing_date?.slice(0, 10))).toEqual([
			'2027-01-04',
			undefined,
			'2027-01-12',
			'2027-01-16'
		]);
	});

	it('stops at an empty page', async () => {
		fetchMock
			.mockResolvedValueOnce(page(fixture('ncai-1.html')))
			.mockResolvedValueOnce(page('<main>No jobs</main>'));
		expect((await run()).urls).toHaveLength(2);
	});

	it('never reads past the page limit', async () => {
		const maxPages = 6;
		const adapterConfig = ncai.adapterConfig as { pagination: { url_template: string } };
		let number = 0;
		fetchMock.mockImplementation(async () =>
			page(
				`<article class="x_jobCardContainer"><h4>Job</h4><a href="/job/${++number}">More</a></article>`
			)
		);
		const { result, urls } = await run({
			...ncai,
			adapterConfig: {
				...adapterConfig,
				pagination: { ...adapterConfig.pagination, max_pages: maxPages }
			}
		});
		expect(urls).toHaveLength(maxPages);
		expect(await read(ncai.slug, result.rawContent!)).toHaveLength(maxPages);
	});

	it('fails the run when a later page fails, rather than report a short list', async () => {
		fetchMock
			.mockResolvedValueOnce(page(fixture('ncai-1.html')))
			.mockResolvedValueOnce(page('', 503));
		expect((await run()).result).toMatchObject({ success: false, httpStatusCode: 503 });
	});

	it('keeps 20 seconds between any two NAFOA requests', async () => {
		const sentAt: number[] = [];
		fetchMock.mockImplementation(async () => {
			sentAt.push(Date.now());
			return page('ok');
		});
		const reads = [fetchText('https://nafoa.org/a'), fetchText('https://nafoa.org/b')];
		await vi.runAllTimersAsync();
		await Promise.all(reads);
		expect(sentAt[1]! - sentAt[0]!).toBeGreaterThanOrEqual(20_000);
	});
});
