import { describe, expect, it } from 'vitest';
import {
	collectStoredKeys,
	objectKeyFromStoredUrl,
	partitionInventory,
	readStoredKeys,
	storageHostMatcher
} from '../scripts/lib/bucket-copy-plan.mjs';

const ourHosts = storageHostMatcher([
	'old-bucket.example.com',
	'KB.example.org',
	'old.example.com'
]);

describe('stored URL to bucket key', () => {
	it.each([
		['http://old-bucket.example.com/kb-uploads/events/a.png', 'events/a.png'],
		['https://kb.example.org/uploads/events/a.png?v=2#top', 'events/a.png'],
		['/uploads/avatars/u1.png', 'avatars/u1.png'],
		['/kb-uploads/brand/logo.png', 'brand/logo.png'],
		['/uploads/toolbox/My%20Guide%20%C3%A9t%C3%A9.pdf', 'toolbox/My Guide été.pdf'],
		['/resources/docs/Report%202024.pdf', 'resources/docs/Report 2024.pdf'],
		['https://old.example.com/resources/a.pdf', 'resources/a.pdf'],
		['https://example.com/about', null],
		['https://example.com/images/x.png', null],
		['data:image/png;base64,AAAA', null],
		['/uploads/%E0%A4%A', null],
		['', null],
		[null, null]
	])('%s -> %s', (value, key) => {
		expect(objectKeyFromStoredUrl(value, ourHosts)).toBe(key);
	});

	// Review 2, P2-3: an `/uploads/` path on someone else's host was copied as one of ours.
	it('reads absolute links only on storage hosts and local ones', () => {
		expect(objectKeyFromStoredUrl('https://other.example.net/uploads/events/a.png', ourHosts)).toBe(
			null
		);
		expect(
			objectKeyFromStoredUrl('https://old.example.com.evil.test/uploads/a.png', ourHosts)
		).toBe(null);
		expect(objectKeyFromStoredUrl('https://other.example.net/resources/a.pdf')).toBe(null);
		expect(objectKeyFromStoredUrl('http://localhost:9000/kb-uploads/events/a.png')).toBe(
			'events/a.png'
		);
		expect(objectKeyFromStoredUrl('/uploads/events/a.png')).toBe('events/a.png');
		const keys = collectStoredKeys(
			'<img src="https://other.example.net/uploads/events/x.png"> <img src="https://old.example.com/uploads/events/y.png">',
			new Set(),
			ourHosts
		);
		expect([...keys]).toEqual(['events/y.png']);
	});

	it('finds links in arrays, JSON objects and rich text', () => {
		const keys = collectStoredKeys(
			[
				['https://old.example.com/kb-uploads/events/b.png'],
				{ hero: { image: '/uploads/system/hero.jpg' } },
				'See [the guide](/resources/guides/intro.pdf). Also <img src="/uploads/toolbox/c.png">.',
				'https://elsewhere.example/page'
			],
			new Set(),
			ourHosts
		);
		expect([...keys].sort()).toEqual([
			'events/b.png',
			'resources/guides/intro.pdf',
			'system/hero.jpg',
			'toolbox/c.png'
		]);
	});

	it('reports saved media paths outside the copyable folders', async () => {
		const unsupported = new Set<string>();
		const keys = await readStoredKeys(
			{
				unsafe: async () => [
					{
						image_urls: [
							'https://old.example.com/old/poster.png?version=1',
							'//kb.example.org/other/report.pdf#page=1',
							'https://kb.example.org/uploads/valid.png',
							'https://external.example/old/logo.png'
						],
						description:
							'<a href="https://kb.example.org/about">About</a><img src="https://kb.example.org/old/inline.png">'
					},
					{ value: JSON.stringify({ sections: [{ imageUrl: 'https://kb.example.org/hero.png' }] }) }
				]
			},
			ourHosts,
			{ sample: 'select 1' },
			unsupported
		);
		expect([...keys]).toEqual(['valid.png']);
		expect([...unsupported]).toEqual([
			'https://old.example.com/old/poster.png',
			'https://kb.example.org/other/report.pdf',
			'https://kb.example.org/old/inline.png',
			'https://kb.example.org/hero.png'
		]);
	});

	it('keeps a file name with spaces whole instead of adding a cut-off key', () => {
		const keys = collectStoredKeys('/uploads/events/spring flyer ü – final.jpg');
		expect([...keys]).toEqual(['events/spring flyer ü – final.jpg']);
	});
});

describe('partition by published links', () => {
	it('keeps linked and always-public objects and lists the rest and the missing', () => {
		const item = (key: string) => ({ key, size: 1 });
		const result = partitionInventory(
			[
				item('events/pub.png'),
				item('events/draft.png'),
				item('system/logo.png'),
				item('placeholders/a.webp')
			],
			new Set(['events/pub.png', 'events/gone.png']),
			['system/', 'placeholders/']
		);
		expect(result.linked.map((entry) => entry.key)).toEqual([
			'events/pub.png',
			'system/logo.png',
			'placeholders/a.webp'
		]);
		expect(result.unlinked.map((entry) => entry.key)).toEqual(['events/draft.png']);
		expect(result.missing).toEqual(['events/gone.png']);
		expect(result.destinationOnly).toEqual([]);
	});

	it('tells a file uploaded on the new site apart from a broken link', () => {
		const result = partitionInventory(
			[{ key: 'events/pub.png', size: 1 }],
			new Set(['events/pub.png', 'events/gone.png', 'events/new-site.png']),
			[],
			new Map([['events/new-site.png', { key: 'events/new-site.png', size: 1 }]])
		);
		expect(result.missing).toEqual(['events/gone.png']);
		expect(result.destinationOnly).toEqual(['events/new-site.png']);
	});
});
