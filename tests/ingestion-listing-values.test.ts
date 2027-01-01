import { afterEach, expect, it, vi } from 'vitest';
import { grantsGovApiAdapter } from '../src/lib/server/ingestion/adapters/grants-gov-api';
import { htmlSelectorAdapter } from '../src/lib/server/ingestion/adapters/html-selector';
import { listingText } from '../src/lib/server/ingestion/descriptions';
import { applyBestImage } from '../src/lib/server/ingestion/evidence';
import { tidyPlaces } from '../src/lib/server/ingestion/shared';
import type { NormalizedFunding, NormalizedRecord } from '../src/lib/server/ingestion/types';
import { applyFixedValues } from '../src/lib/server/ingestion/validation';

// Made-up pages and records throughout.
vi.mock('node:dns/promises', () => {
	const lookup = async () => [{ address: '93.184.215.14', family: 4 }];
	return { lookup, default: { lookup } };
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

const place = (city: string | null, state: string | null = null) => {
	const record = tidyPlaces({
		coil: 'jobs',
		location_city: city,
		location_state: state,
		is_remote: false,
		is_hybrid: false
	} as unknown as NormalizedRecord) as unknown as Record<string, unknown>;
	return [record.location_city, record.location_state, record.is_remote];
};

it('keeps only one plain town in a city field', () => {
	expect(place('Redfield or Oakton', 'NM')).toEqual([null, 'NM', false]);
	expect(place('Redfield, CO or Oakton', 'NM')).toEqual([null, null, false]);
	expect(place('Truth or Consequences', 'NM')).toEqual(['Truth or Consequences', 'NM', false]);
	expect(place('Remote')).toEqual([null, null, true]);
	expect(place('All Areas', 'CA')).toEqual([null, 'CA', false]);
	expect(place('Example County', 'CA')).toEqual([null, 'CA', false]);
	expect(place('DC')).toEqual(['Washington', 'DC', false]);
	expect(place('Dayton Ohio')).toEqual(['Dayton', 'OH', false]);
	expect(place('West Virginia')).toEqual(['West Virginia', null, false]);
	expect(place('Dayton\n\t  Heights', 'OH')).toEqual(['Dayton Heights', 'OH', false]);
	expect(place('Example Dental Clinic', 'CA')).toEqual([null, 'CA', false]);
	expect(place('River Center, Dayton', 'OH')).toEqual(['Dayton', 'OH', false]);
	expect(place('Grand Example Resort – Dayton', 'OH')).toEqual(['Dayton', 'OH', false]);
});

it('reads a city field that ends in a state as a town and its state', () => {
	expect(place('Dayton, Ohio')).toEqual(['Dayton', 'OH', false]);
	expect(place('Dayton, OH', 'OH')).toEqual(['Dayton', 'OH', false]);
	expect(place('Dayton, Ohio 45402, United States')).toEqual(['Dayton', 'OH', false]);
	expect(place('Dayton, OR 97114, USA')).toEqual(['Dayton', 'OR', false]);
	expect(place('River Center, Dayton, OH')).toEqual(['Dayton', 'OH', false]);
	expect(place('Washington, DC')).toEqual(['Washington', 'DC', false]);
	expect(place('Washington, District of Columbia')).toEqual(['Washington', 'DC', false]);
	expect(place('Washington, D.C. 20001')).toEqual(['Washington', 'DC', false]);
});

it('leaves the city empty when a state follows anything but one town', () => {
	expect(place('Dayton, Xenia, OH')).toEqual([null, 'OH', false]);
	expect(place('Dayton and Xenia, OH')).toEqual([null, 'OH', false]);
	expect(place('Dayton or Xenia, OH')).toEqual([null, 'OH', false]);
	expect(place('Dayton, OH, Reno, NV')).toEqual([null, null, false]);
	expect(place('Dayton, Ohio', 'KY')).toEqual([null, 'KY', false]);
	expect(place('Example County, CA')).toEqual([null, 'CA', false]);
	expect(place('All Areas, CA')).toEqual([null, 'CA', false]);
	expect(place('Remote, CA')).toEqual([null, 'CA', true]);
	expect(place('Example Dental Clinic, CA')).toEqual([null, 'CA', false]);
	expect(place('Example Community Center, CA')).toEqual([null, 'CA', false]);
	expect(place('Board Room, CA')).toEqual([null, 'CA', false]);
});

it('tidies the spacing of a place and reads a repeated town once', () => {
	expect(
		tidyPlaces({
			coil: 'events',
			location_name: 'Dayton, OH, Dayton, OH',
			location_address: '1 Main St\t\n\n  Dayton, OH'
		} as unknown as NormalizedRecord)
	).toMatchObject({
		location_name: 'Dayton, OH',
		location_address: '1 Main St Dayton, OH'
	});
});

it('counts a funding entry that opens with a past last deadline as closed', async () => {
	const config = {
		itemSelector: 'article',
		fieldRules: {
			title: { selector: 'h2' },
			status: { selector: 'p', pattern: '^\\s*((?:Last|Most Recent) Deadline:?.*)$' }
		}
	};
	const parsed = await htmlSelectorAdapter.parse(
		`<article><h2>Past month</h2><p>Last Deadline: May 2000</p></article>
		 <article><h2>Past day</h2><p>Most Recent Deadline: June 3, 2000</p></article>
		 <article><h2>Still ahead</h2><p>Last Deadline: May 2100</p></article>`,
		config
	);
	const { records } = await htmlSelectorAdapter.normalize(parsed.items, 'funding', config);
	expect((records as NormalizedFunding[]).map((record) => record.status)).toEqual([
		'closed',
		'closed',
		'open'
	]);
});

it('states only the funding type the page states once a source has a rule for it', async () => {
	const config = {
		itemSelector: 'article',
		fieldRules: {
			title: { selector: 'h2' },
			funding_type: { selector: 'h2', pattern: '\\b(Grants?|Scholarships?|Loan|Award)\\b' }
		}
	};
	const parsed = await htmlSelectorAdapter.parse(
		`<article><h2>Garden Grants</h2></article><article><h2>Study Scholarship</h2></article>
		 <article><h2>Mural contest</h2></article>`,
		config
	);
	const { records } = await htmlSelectorAdapter.normalize(parsed.items, 'funding', config);
	expect((records as NormalizedFunding[]).map((record) => record.funding_type)).toEqual([
		'grant',
		'scholarship',
		null
	]);
});

it('matches a field pattern against the text without its outer spaces', async () => {
	const config = {
		itemSelector: 'article',
		fieldRules: {
			title: { selector: 'h2' },
			location_name: { selector: 'h2', pattern: '^Visit (.+)$' }
		}
	};
	const parsed = await htmlSelectorAdapter.parse(
		'<article><h2>\n\t  Visit Dayton  \n</h2></article>',
		config
	);
	expect(parsed.items[0].fields.location_name).toBe('Dayton');
});

it('follows up to twenty pages', async () => {
	vi.useFakeTimers();
	let pages = 0;
	vi.stubGlobal('fetch', async () => {
		pages += 1;
		return new Response(`<article><h2>Item ${pages}</h2></article>`, {
			headers: { 'content-type': 'text/html' }
		});
	});
	const run = htmlSelectorAdapter.fetch({
		sourceUrl: 'https://example.org/list',
		adapterConfig: {
			itemSelector: 'article',
			fieldRules: { title: { selector: 'h2' } },
			pagination: { url_template: 'https://example.org/list/{page}/', max_pages: 25 }
		}
	} as never);
	await vi.runAllTimersAsync();
	expect((await run).success).toBe(true);
	expect(pages).toBe(20);
});

it('names the agency without the code of one of its offices', async () => {
	const names = async (rows: [string, string][]) => {
		const parsed = await grantsGovApiAdapter.parse(
			JSON.stringify({
				items: rows.map(([agency, agencyCode], index) => ({
					id: String(index),
					title: 'Program ' + index,
					agency,
					agencyCode
				}))
			}),
			{}
		);
		const { records } = await grantsGovApiAdapter.normalize(parsed.items, 'funding', {});
		return (records as NormalizedFunding[]).map((record) => record.funder_name);
	};
	expect(
		await names([
			['Office of Examples - XYZ', 'AAA-BBB-XYZ'],
			['DOC EXAMPLE - ABC Production', 'DOC-ABC'],
			['12A345 Example Administration', 'AAA'],
			['Department of Examples - FEMA', 'DHS-DHS']
		])
	).toEqual([
		'Office of Examples',
		'DOC EXAMPLE',
		'Example Administration',
		'Department of Examples - FEMA'
	]);
});

it("lets a source state the event type in place of the feed's headings", () => {
	const record = { coil: 'events', event_type: 'Calendar | Calendar of places' };
	expect(
		applyFixedValues(record as unknown as NormalizedRecord, {
			fixedValues: { event_type: 'Powwow' }
		})
	).toMatchObject({ event_type: 'Powwow' });
});

it("never stores a site's logo as the item's picture", () => {
	const record = { coil: 'funding', image_url: null } as unknown as NormalizedRecord;
	expect(
		applyBestImage(record, [
			{ url: 'https://example.org/sample-logo.png', isMeaningful: false } as never
		]).image_url
	).toBeNull();
});

it('drops a sentence that no longer says who to call or where to write', () => {
	expect(listingText('Apply by Friday. Forms may be emailed to jobs@example.org.')).toBe(
		'Apply by Friday.'
	);
	expect(listingText('Forms are due Friday. Staff can call 707-555-0134.')).toBe(
		'Forms are due Friday.'
	);
});

it('keeps the sentence before a dropped one, however the dropped one starts', () => {
	const kept = 'Awards up to $5,000.';
	for (const dropped of [
		'501(c)(3) organizations may email grants@example.org.',
		'"Late" applicants may email grants@example.org."',
		'(Nonprofits may email grants@example.org.)',
		'eligible groups can call 707-555-0134.',
		'• Tribes may email grants@example.org'
	])
		expect(listingText(`${kept} ${dropped}`)).toBe(kept);
});

it('does not end a sentence at an abbreviation, a decimal or a web address', () => {
	const kept = 'Grants reach $1.5 million.';
	for (const dropped of [
		'Groups in the U.S. Southwest may email grants@example.org.',
		'Partners of Dr. Lee at St. Mary Inc. may email grants@example.org.',
		'Small projects, e.g. The Garden, may email grants@example.org.',
		'Visitors after 9 a.m. or on example.org/apply.html may call 707-555-0134.'
	])
		expect(listingText(`${kept} ${dropped}`)).toBe(kept);
	expect(listingText('Doors open at 9 a.m. Applicants may email grants@example.org.')).toBe(
		'Doors open at 9 a.m.'
	);
});

it('keeps the sentences after a dropped one', () => {
	expect(
		listingText(
			'Apply now. Tribes may email a@example.org. Staff can call 707-555-0134. 2027 only.'
		)
	).toBe('Apply now. 2027 only.');
	expect(listingText('Tribes may email a@example.org. awards are small.')).toBe(
		'awards are small.'
	);
});

it('keeps a sentence too long to find the start of', () => {
	const long = `Groups ${'and their partners '.repeat(40)}may email`;
	expect(listingText(`${long} grants@example.org.`)).toBe(`${long}.`);
});
