import { describe, expect, it } from 'vitest';
import { grantsGovApiAdapter } from '../src/lib/server/ingestion/adapters/grants-gov-api';
import { htmlSelectorAdapter } from '../src/lib/server/ingestion/adapters/html-selector';
import { stripHtml } from '../src/lib/utils/format';
import { parseIcalEvents } from '../src/lib/server/ingestion/adapters/ical-shared';
import type { NormalizedFunding, NormalizedJob } from '../src/lib/server/ingestion/types';

describe('grants_gov_api adapter', () => {
	it('reads the field names search2 returns', async () => {
		const raw = JSON.stringify({
			items: [
				{
					id: '356164',
					number: 'PAR-24-235',
					title: 'Tribal Undergraduate to Graduate Research Training',
					agencyCode: 'HHS-NIH11',
					agency: 'National Institutes of Health',
					openDate: '06/01/2024',
					closeDate: '01/25/2027',
					oppStatus: 'posted',
					cfdaList: ['93.307', '93.361']
				},
				{ id: 351234, title: 'Forecast without a close date', oppStatus: 'forecasted' }
			]
		});
		const parsed = await grantsGovApiAdapter.parse(raw, {});
		expect(parsed.items.map((item) => item.sourceItemId)).toEqual(['356164', '351234']);
		expect(parsed.items[0]!.sourceItemUrl).toBe(
			'https://www.grants.gov/search-results-detail/356164'
		);

		const { records } = await grantsGovApiAdapter.normalize(parsed.items, 'funding', {});
		const [posted, forecast] = records as NormalizedFunding[];
		expect(posted).toMatchObject({
			title: 'Tribal Undergraduate to Graduate Research Training',
			organization_name: 'National Institutes of Health',
			funder_name: 'National Institutes of Health',
			opportunity_number: 'PAR-24-235',
			cfda_number: '93.307, 93.361',
			url: 'https://www.grants.gov/search-results-detail/356164',
			application_url: 'https://www.grants.gov/search-results-detail/356164',
			is_rolling: false,
			status: 'open'
		});
		expect(posted!.deadline?.slice(0, 10)).toBe('2027-01-25');
		expect(forecast).toMatchObject({
			title: 'Forecast without a close date',
			url: 'https://www.grants.gov/search-results-detail/351234',
			deadline: null,
			status: 'upcoming'
		});
	});

	it('still prefers the older field names when present', async () => {
		const raw = JSON.stringify({
			items: [
				{
					id: '1',
					opportunityNumber: 'HHS-2027-IHS-1',
					opportunityTitle: 'Older payload',
					agencyName: 'Indian Health Service',
					opportunityLink: 'https://example.org/opportunity'
				}
			]
		});
		const parsed = await grantsGovApiAdapter.parse(raw, {});
		expect(parsed.items[0]).toMatchObject({
			sourceItemId: 'HHS-2027-IHS-1',
			sourceItemUrl: 'https://example.org/opportunity'
		});
		const { records } = await grantsGovApiAdapter.normalize(parsed.items, 'funding', {});
		expect(records[0]).toMatchObject({
			title: 'Older payload',
			organization_name: 'Indian Health Service',
			opportunity_number: 'HHS-2027-IHS-1',
			url: 'https://example.org/opportunity'
		});
	});
});

describe('html_selector adapter', () => {
	it('resolves relative item links against the base URL', async () => {
		const html = `
			<article class="job"><h4>Controller</h4><a href="/resources/job-listings/controller">Apply</a></article>
			<article class="job"><h4>Analyst</h4><a href="https://jobs.example.org/analyst">Apply</a></article>`;
		const parsed = await htmlSelectorAdapter.parse(html, {
			itemSelector: 'article.job',
			baseUrl: 'https://www.ncai.org',
			fieldRules: {
				title: { selector: 'h4', extract: 'text', transform: 'trim' },
				url: { selector: 'a[href]', extract: 'href' }
			}
		});
		expect(parsed.items.map((item) => item.sourceItemUrl)).toEqual([
			'https://www.ncai.org/resources/job-listings/controller',
			'https://jobs.example.org/analyst'
		]);

		const { records } = await htmlSelectorAdapter.normalize(parsed.items, 'jobs', {});
		const [job] = records as NormalizedJob[];
		expect(job).toMatchObject({
			title: 'Controller',
			url: 'https://www.ncai.org/resources/job-listings/controller',
			application_url: 'https://www.ncai.org/resources/job-listings/controller'
		});
	});
});

describe('parseIcalEvents', () => {
	it('decodes text once, including numeric entities, and tolerates an invalid character', () => {
		expect(stripHtml('<b>Arts</b> &amp;lt; &#38;gt; &#x26;quot; &lt; &#x1F333;')).toBe(
			'Arts &lt; &gt; &quot; < 🌳'
		);
		expect(stripHtml('Curator&#99999999;s Tour')).toBe('Curator�s Tour');
	});

	it('decodes HTML entities in event titles', () => {
		const ics = [
			'BEGIN:VCALENDAR',
			'VERSION:2.0',
			'BEGIN:VEVENT',
			'UID:nmai-1',
			'DTSTART:20270105T150000Z',
			'SUMMARY:NY | Curator&#39;s Tour: Art &amp; Craft',
			'END:VEVENT',
			'END:VCALENDAR'
		].join('\r\n');
		expect(parseIcalEvents(ics).map((event) => event.summary)).toEqual([
			"NY | Curator's Tour: Art & Craft"
		]);
	});
});
