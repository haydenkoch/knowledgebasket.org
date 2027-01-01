import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isAbsoluteHttpUrl } from '$lib/config/public-assets';

// Public detail pages print a stored website as a link and in their structured data.
// Only a web address may get there: a javascript: or data: value would run when clicked.

const pages = {
	'src/routes/o/[slug]/+page.svelte': 'organization',
	'src/routes/v/[slug]/+page.svelte': 'venue',
	'src/routes/red-pages/[slug]/+page.svelte': 'item'
};

describe('public website links', () => {
	it('accept only http and https addresses', () => {
		expect(isAbsoluteHttpUrl('https://example.org')).toBe(true);
		expect(isAbsoluteHttpUrl('http://example.org/a')).toBe(true);
		for (const bad of [
			'javascript:alert(1)',
			'JavaScript:alert(1)',
			'data:text/html,x',
			'//evil',
			''
		])
			expect(isAbsoluteHttpUrl(bad), bad).toBe(false);
	});

	it.each(Object.entries(pages))('%s reads the website only through the check', (file, obj) => {
		const source = readFileSync(file, 'utf8');
		expect(source).toContain(
			`const website = $derived(isAbsoluteHttpUrl(${obj}?.website) ? ${obj}?.website : null);`
		);
		expect(source.split(`${obj}?.website`).length - 1).toBe(2);
		expect(source).not.toMatch(new RegExp(`\\b${obj}\\.website\\b`));
	});
});
