import { expect, it } from 'vitest';
import { rssGenericAdapter } from '../src/lib/server/ingestion/adapters/rss-generic';

// Blogger-style Atom lists the comments feed and the entry's own feed URL
// before the page link.
it('uses the alternate link of an Atom entry', async () => {
	const atom =
		'<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Tribal News</title>' +
		'<entry><id>tag:example.org,2027:1</id><title>Grant round opens</title><updated>2027-01-05T00:00:00Z</updated>' +
		'<link rel="replies" type="application/atom+xml" href="https://example.org/feeds/1/comments"/>' +
		'<link rel="self" href="https://example.org/feeds/1"/>' +
		'<link rel="alternate" type="text/html" href="https://example.org/2027/01/grant-round"/></entry></feed>';
	const parsed = await rssGenericAdapter.parse(atom, {});
	expect(parsed.items[0]!.sourceItemUrl).toBe('https://example.org/2027/01/grant-round');
	expect(parsed.items[0]!.fields.url).toBe('https://example.org/2027/01/grant-round');
});

it('still reads a single link and a plain RSS link', async () => {
	const atom =
		'<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>News</title>' +
		'<entry><id>a</id><title>One</title><link href="https://example.org/one"/></entry></feed>';
	const rss =
		'<?xml version="1.0"?><rss version="2.0"><channel><title>News</title>' +
		'<item><title>Two</title><link>https://example.org/two</link></item></channel></rss>';
	expect((await rssGenericAdapter.parse(atom, {})).items[0]!.sourceItemUrl).toBe(
		'https://example.org/one'
	);
	expect((await rssGenericAdapter.parse(rss, {})).items[0]!.sourceItemUrl).toBe(
		'https://example.org/two'
	);
});
