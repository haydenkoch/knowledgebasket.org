import { expect, it } from 'vitest';
import { rssGenericAdapter } from '../src/lib/server/ingestion/adapters/rss-generic';

const rss = `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Feed</title>
<item><title>Arts grant</title><link>https://example.org/a</link><description>Short excerpt</description>
<content:encoded><![CDATA[<p>Full text with the deadline June 30.</p>]]></content:encoded></item></channel></rss>`;

// The parser drops namespace prefixes, so <content:encoded> is stored as
// "encoded" and the "content:encoded" key (in code and in seeded field maps)
// never matched: imports kept the excerpt and lost the article.
it.each([{}, { fieldMap: { description: ['content:encoded', 'description'] } }])(
	'reads the full article body, not the excerpt (%#)',
	async (config) => {
		const parsed = await rssGenericAdapter.parse(rss, config as never);
		expect(String(parsed.items[0]!.fields.description)).toContain('Full text');
	}
);
