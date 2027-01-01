import { describe, expect, it } from 'vitest';
import { grantsGovApiAdapter } from '../src/lib/server/ingestion/adapters/grants-gov-api';

describe('grants_gov_api plain text', () => {
	it('decodes character references once, and leaves the description as HTML', async () => {
		const parsed = await grantsGovApiAdapter.parse(
			JSON.stringify({
				items: [
					{
						id: '1',
						title:
							'Readiness (RARI) &ndash; Recurring &mdash; Tribes&rsquo; &ldquo;Caf&eacute;&rdquo;&hellip; &#8211; &amp;lt; &lt;b&gt; R&D',
						agency: 'Bureau of Land Management &amp; Espa&ntilde;ola',
						categoryExplanation: 'Parks &ndash; Trails, Arts &amp; Culture',
						eligibleApplicants: '<p>Tribes&rsquo; governments &amp;lt; 5 &lt;b&gt;</p>',
						synopsis: '<p>Fish &amp;lt; game</p>'
					}
				]
			}),
			{}
		);
		const { records } = await grantsGovApiAdapter.normalize(parsed.items, 'funding', {});

		expect(records[0]).toMatchObject({
			title: 'Readiness (RARI) – Recurring — Tribes’ “Café”… – &lt; <b> R&D',
			organization_name: 'Bureau of Land Management & Española',
			funder_name: 'Bureau of Land Management & Española',
			tags: ['Parks – Trails', 'Arts & Culture'],
			eligibility: 'Tribes’ governments &lt; 5 <b>',
			// As before: descriptions do not go through the new decoding.
			description: 'Fish &lt; game'
		});
	});
});
