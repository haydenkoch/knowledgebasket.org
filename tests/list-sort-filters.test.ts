import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { inArray } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { funding, jobs } from '$lib/server/db/schema';
import { loadBrowse } from '$lib/server/browse';
import { startDevServer } from './helpers/dev-server';

const day = 24 * 60 * 60 * 1000;
const soon = (days: number) => new Date(Date.now() + days * day);
const ago = (minutes: number) => new Date(Date.now() - minutes * 60 * 1000);

// Three rows per list, set up so each order is different: by name it is A, B, C;
// by deadline B, C, A; by last update A, C, B.
describe.runIf(Boolean(process.env.DATABASE_URL))('funding and jobs list sort and filters', () => {
	it('jobs: each sort order, the default order and the Indigenous priority filter', async () => {
		const key = crypto.randomUUID();
		const row = (
			name: string,
			deadline: number,
			updated: number,
			indigenousPriority: boolean,
			workArrangement: string
		) => ({
			slug: `${name.toLowerCase()}-${key}`,
			title: `${name} ${key}`,
			status: 'published',
			publishedAt: new Date(),
			applicationDeadline: soon(deadline),
			updatedAt: ago(updated),
			indigenousPriority,
			workArrangement
		});
		const rows = await db
			.insert(jobs)
			.values([
				row('Alder', 30, 1, true, 'remote'),
				row('Birch', 10, 3, false, 'remote'),
				row('Cedar', 20, 2, true, 'hybrid')
			])
			.returning({ id: jobs.id });
		try {
			const list = async (query = '') => {
				const { search } = await loadBrowse(
					new URL(`http://localhost/jobs?q=${key}${query}`),
					'jobs'
				);
				return {
					names: search.results.map((result) => result.title.split(' ')[0]),
					facets: search.facets
				};
			};

			// No sort chosen: recently updated first, as before.
			expect((await list()).names).toEqual(['Alder', 'Cedar', 'Birch']);
			expect((await list('&sort=recent')).names).toEqual(['Alder', 'Cedar', 'Birch']);
			expect((await list('&sort=date')).names).toEqual(['Birch', 'Cedar', 'Alder']);
			expect((await list('&sort=title')).names).toEqual(['Alder', 'Birch', 'Cedar']);

			const priority = await list('&indigenousPriority=yes&sort=title');
			expect(priority.names).toEqual(['Alder', 'Cedar']);
			expect(priority.facets.find((facet) => facet.key === 'indigenousPriority')?.buckets).toEqual([
				expect.objectContaining({ value: 'yes', count: 2, active: true })
			]);

			// Together with a filter that was already there, and with a sort.
			expect((await list('&indigenousPriority=yes&workArrangement=remote')).names).toEqual([
				'Alder'
			]);
			expect((await list('&indigenousPriority=yes&sort=date')).names).toEqual(['Cedar', 'Alder']);
			expect((await list('&indigenousPriority=yes&workArrangement=in_office')).names).toEqual([]);
		} finally {
			await db.delete(jobs).where(
				inArray(
					jobs.id,
					rows.map((r) => r.id)
				)
			);
		}
	});

	it('funding: each sort order, the default order and the who-can-apply filter', async () => {
		const key = crypto.randomUUID();
		const row = (
			name: string,
			deadline: number,
			updated: number,
			eligibilityType: string,
			eligibilityTypes: string[],
			fundingType: string
		) => ({
			slug: `${name.toLowerCase()}-${key}`,
			title: `${name} ${key}`,
			status: 'published',
			publishedAt: new Date(),
			applicationStatus: 'open',
			deadline: soon(deadline),
			updatedAt: ago(updated),
			eligibilityType,
			eligibilityTypes,
			fundingType
		});
		const rows = await db
			.insert(funding)
			.values([
				row('Aspen', 30, 1, 'individual', ['tribal_gov', 'nonprofit'], 'grant'),
				// The older single value says "tribal_gov"; the list is what counts.
				row('Bay', 10, 3, 'tribal_gov', ['individual'], 'loan'),
				row('Cypress', 20, 2, 'tribal_gov', ['nonprofit'], 'grant')
			])
			.returning({ id: funding.id });
		try {
			const list = async (query = '') => {
				const { search } = await loadBrowse(
					new URL(`http://localhost/funding?q=${key}${query}`),
					'funding'
				);
				return {
					names: search.results.map((result) => result.title.split(' ')[0]),
					facets: search.facets
				};
			};

			// No sort chosen: soonest deadline first, as before.
			expect((await list()).names).toEqual(['Bay', 'Cypress', 'Aspen']);
			expect((await list('&sort=date')).names).toEqual(['Bay', 'Cypress', 'Aspen']);
			expect((await list('&sort=recent')).names).toEqual(['Aspen', 'Cypress', 'Bay']);
			expect((await list('&sort=title')).names).toEqual(['Aspen', 'Bay', 'Cypress']);

			const tribal = await list('&eligibilityType=tribal_gov');
			expect(tribal.names).toEqual(['Aspen']);
			// A listing is counted once under each group it names.
			expect(tribal.facets.find((facet) => facet.key === 'eligibilityType')?.buckets).toEqual([
				expect.objectContaining({ value: 'nonprofit', label: 'Nonprofit', count: 2 }),
				expect.objectContaining({ value: 'individual', label: 'Individual', count: 1 }),
				expect.objectContaining({
					value: 'tribal_gov',
					label: 'Tribal government',
					count: 1,
					active: true
				})
			]);

			// Two choices widen the list, like the other filters.
			expect(
				(await list('&eligibilityType=tribal_gov&eligibilityType=individual&sort=title')).names
			).toEqual(['Aspen', 'Bay']);

			// Together with filters that were already there, and with a sort.
			expect((await list('&eligibilityType=nonprofit&sort=title')).names).toEqual([
				'Aspen',
				'Cypress'
			]);
			expect((await list('&eligibilityType=nonprofit&type=grant&status=open')).names).toEqual([
				'Cypress',
				'Aspen'
			]);
			expect((await list('&eligibilityType=nonprofit&type=loan')).names).toEqual([]);
		} finally {
			await db.delete(funding).where(
				inArray(
					funding.id,
					rows.map((r) => r.id)
				)
			);
		}
	});

	it('finds and counts a listing the old site saved with a retired spelling', async () => {
		const key = crypto.randomUUID();
		const row = (name: string) => ({
			slug: `${name.toLowerCase()}-${key}`,
			title: `${name} ${key}`,
			status: 'published',
			publishedAt: new Date()
		});
		const jobRows = await db
			.insert(jobs)
			.values([
				{ ...row('Alder'), jobType: 'full_time' },
				{ ...row('Birch'), jobType: 'full-time' },
				{ ...row('Cedar'), jobType: 'part-time' },
				{ ...row('Dune'), jobType: 'As Needed' },
				{ ...row('Elm'), jobType: 'as-needed' }
			])
			.returning({ id: jobs.id });
		const fundingRows = await db
			.insert(funding)
			.values([
				{ ...row('Aspen'), eligibilityTypes: ['Nonprofits', 'Elders'] },
				{ ...row('Bay'), eligibilityTypes: ['nonprofit', 'Nonprofits', 'Tribal governments'] },
				{ ...row('Cypress'), eligibilityTypes: ['individual'] },
				row('Dogwood')
			])
			.returning({ id: funding.id });
		try {
			const list = async (scope: 'jobs' | 'funding', filter: string, value: string) => {
				const { search } = await loadBrowse(
					new URL(`http://localhost/${scope}?q=${key}&sort=title&${filter}=${value}`),
					scope
				);
				const buckets = search.facets.find((facet) => facet.key === filter)?.buckets ?? [];
				return [
					search.results.map((result) => result.title.split(' ')[0]),
					Object.fromEntries(buckets.map((bucket) => [bucket.value, bucket.count]))
				];
			};
			const types = { 'full-time': 2, 'part-time': 1, 'As Needed': 1, 'as-needed': 1 };
			expect(await list('jobs', 'type', 'full-time')).toEqual([['Alder', 'Birch'], types]);
			// A type nobody joined is matched as written.
			expect(await list('jobs', 'type', 'as-needed')).toEqual([['Elm'], types]);
			const counts = { nonprofit: 2, Elders: 1, tribal_gov: 1, individual: 1 };
			expect(await list('funding', 'eligibilityType', 'nonprofit')).toEqual([
				['Aspen', 'Bay'],
				counts
			]);
			expect(await list('funding', 'eligibilityType', 'tribal_gov')).toEqual([['Bay'], counts]);
			expect(await list('funding', 'eligibilityType', 'Elders')).toEqual([['Aspen'], counts]);
		} finally {
			const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
			await db.delete(jobs).where(inArray(jobs.id, ids(jobRows)));
			await db.delete(funding).where(inArray(funding.id, ids(fundingRows)));
		}
	});
});

describe.runIf(Boolean(process.env.DATABASE_URL))('funding and jobs list pages', () => {
	const key = crypto.randomUUID();
	const listing = (name: string) => ({
		slug: `${name}-${key}`,
		title: `${name} ${key}`,
		status: 'published',
		publishedAt: new Date()
	});
	let server: Awaited<ReturnType<typeof startDevServer>>;
	let jobId: string;
	let fundingId: string;

	beforeAll(async () => {
		[{ id: jobId }] = await db
			.insert(jobs)
			.values({
				...listing('ranger'),
				applicationDeadline: soon(30),
				indigenousPriority: true,
				workArrangement: 'remote'
			})
			.returning({ id: jobs.id });
		[{ id: fundingId }] = await db
			.insert(funding)
			.values({
				...listing('grant'),
				applicationStatus: 'open',
				deadline: soon(30),
				eligibilityTypes: ['nonprofit']
			})
			.returning({ id: funding.id });
		server = await startDevServer(4184);
	});

	afterAll(async () => {
		await server?.stop();
		if (jobId) await db.delete(jobs).where(inArray(jobs.id, [jobId]));
		if (fundingId) await db.delete(funding).where(inArray(funding.id, [fundingId]));
	});

	const load = async (path: string) =>
		cheerio.load(await fetch(server.baseUrl + path).then((response) => response.text()));
	const sortLinks = ($: cheerio.CheerioAPI, name: string) =>
		$(`nav[aria-label="${name}"] a`)
			.toArray()
			.map((link) => [
				$(link).text().trim(),
				$(link).attr('href'),
				$(link).attr('aria-current') ?? null
			]);

	it('jobs: a labelled sort menu that keeps the filters, and a labelled priority filter', async () => {
		// No sort in the address: "Recently updated" is current and links to the plain address.
		expect(sortLinks(await load(`/jobs?q=${key}`), 'Sort jobs')).toEqual([
			['Deadline', `/jobs?q=${key}&sort=date`, null],
			['Recently updated', `/jobs?q=${key}`, 'true'],
			['A to Z', `/jobs?q=${key}&sort=title`, null]
		]);

		const $ = await load(`/jobs?q=${key}&sort=title&workArrangement=remote&indigenousPriority=yes`);
		const chosen = '&workArrangement=remote&indigenousPriority=yes';
		expect(sortLinks($, 'Sort jobs')).toEqual([
			['Deadline', `/jobs?q=${key}&sort=date${chosen}`, null],
			['Recently updated', `/jobs?q=${key}${chosen}`, null],
			['A to Z', `/jobs?q=${key}&sort=title${chosen}`, 'true']
		]);
		const pill = $('[role="group"][aria-label="Indigenous priority"] button').first();
		expect(pill.text()).toContain('Indigenous hires prioritized');
		expect(pill.attr('aria-pressed')).toBe('true');
		expect($('h3').text()).toContain(`ranger ${key}`);

		// Nothing matches: a plain message, not an empty page.
		const empty = await load(
			`/jobs?q=${key}&indigenousPriority=yes&workArrangement=hybrid&type=part-time`
		);
		expect(empty('section[aria-label$=" results"]').text()).toContain('No jobs found');
		expect(empty('.kb-refine-select').first().text().trim()).toBe('Part-time');
	});

	it('funding: a labelled sort menu and a labelled who-can-apply filter', async () => {
		const $ = await load(`/funding?q=${key}&eligibilityType=nonprofit`);
		const kept = `/funding?q=${key}&eligibilityType=nonprofit`;
		expect(sortLinks($, 'Sort opportunities')).toEqual([
			['Deadline', kept, 'true'],
			['Recently updated', `${kept}&sort=recent`, null],
			['A to Z', `${kept}&sort=title`, null]
		]);
		const pill = $('[role="group"][aria-label="Who can apply"] button').first();
		expect(pill.text()).toContain('Nonprofit');
		expect(pill.attr('aria-pressed')).toBe('true');
		expect($('section[aria-label$=" results"]').text()).toContain(`grant ${key}`);

		const empty = await load(`/funding?q=${key}&eligibilityType=individual`);
		expect(empty('section[aria-label$=" results"]').text()).toContain('No opportunities found');
	});
});

it('sends a link with a retired filter spelling to the one used now', async () => {
	const target = (address: string, scope: 'jobs' | 'funding') =>
		loadBrowse(new URL(address, 'http://localhost'), scope).then(
			() => null,
			(answer: { status: number; location: string }) => [answer.status, answer.location]
		);
	expect(await target('/jobs?q=care&type=full_time&type=full-time&sector=health', 'jobs')).toEqual([
		302,
		'/jobs?q=care&sector=health&type=full-time'
	]);
	expect(await target('/jobs?type=Part-Time&type=Seasonal', 'jobs')).toEqual([
		302,
		'/jobs?type=part-time&type=Seasonal'
	]);
	expect(await target('/funding?eligibilityType=TRIBAL+GOVERNMENT', 'funding')).toEqual([
		302,
		'/funding?eligibilityType=tribal_gov'
	]);
	expect(
		await target('/funding?eligibilityType=Nonprofits&eligibilityType=Students', 'funding')
	).toEqual([302, '/funding?eligibilityType=nonprofit&eligibilityType=Students']);
});
