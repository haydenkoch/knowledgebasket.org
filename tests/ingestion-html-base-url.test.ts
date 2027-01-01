import { expect, it } from 'vitest';
import { htmlSelectorAdapter } from '../src/lib/server/ingestion/adapters/html-selector';

// Relative links belong to the page that was fetched. They were resolved
// against the source's home URL, so a listing page on another host or path
// produced dead links and the wrong URL for duplicate matching.
it('relative links on an HTML source resolve against the fetched page', async () => {
	const result = await htmlSelectorAdapter.parse(
		'<article><h2><a href="/e/12">Spring Gathering</a></h2></article>',
		{
			__sourceUrl: 'https://tribe.example/',
			__fetchUrl: 'https://events.tribe.example/list/'
		}
	);
	expect(result.items[0]?.sourceItemUrl).toBe('https://events.tribe.example/e/12');
});

it('a source with no separate fetch URL still resolves against its own URL', async () => {
	const result = await htmlSelectorAdapter.parse(
		'<article><h2><a href="/e/12">Spring Gathering</a></h2></article>',
		{ __sourceUrl: 'https://tribe.example/events/', __fetchUrl: null }
	);
	expect(result.items[0]?.sourceItemUrl).toBe('https://tribe.example/e/12');
});
