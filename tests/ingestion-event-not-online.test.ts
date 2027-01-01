import { expect, it } from 'vitest';
import { rssGenericAdapter } from '../src/lib/server/ingestion/adapters/rss-generic';
import { htmlSelectorAdapter } from '../src/lib/server/ingestion/adapters/html-selector';
import type { NormalizedEvent, ParsedItem } from '../src/lib/server/ingestion/types';

const item = (fields: Record<string, unknown>) =>
	({ fields, sourceItemId: 'a', sourceItemUrl: 'https://news.example.org/powwow' }) as ParsedItem;

// A feed or page says nothing about an event being online. Every RSS event, and
// every HTML event without a location, was published with an Online badge and a
// "join" link pointing at the article.
it('an RSS event with a place is not marked online', async () => {
	const result = await rssGenericAdapter.normalize(
		[
			item({
				title: 'Spring Powwow',
				url: 'https://news.example.org/powwow',
				start_date: '2027-06-01',
				location: 'Grange Hall'
			})
		],
		'events',
		{}
	);
	const event = result.records[0] as NormalizedEvent;
	expect(event.location_name).toBe('Grange Hall');
	expect(event.is_virtual).toBe(false);
	expect(event.virtual_url).toBeNull();
});

it('an HTML event with no location listed is not marked online', async () => {
	const result = await htmlSelectorAdapter.normalize(
		[item({ title: 'Spring Powwow', url: 'https://news.example.org/powwow', date: '2027-06-01' })],
		'events',
		{}
	);
	const event = result.records[0] as NormalizedEvent;
	expect(event.is_virtual).toBe(false);
	expect(event.virtual_url).toBeNull();
});
