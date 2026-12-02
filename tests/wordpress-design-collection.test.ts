import { describe, it, expect } from 'vitest';
import { designDeclarations, designFontFaces } from '../src/lib/data/wordpress-design';
import { decodeCollectionItems, collectionDate } from '../src/lib/data/wordpress-collection';
const item = {
	id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
	kind: 'funding' as const,
	slug: 'support',
	title: 'Support',
	excerpt: 'Details',
	imageUrl: 'https://example.test/image.jpg',
	organization: 'Example',
	date: '2030-01-05',
	featured: false
};
describe('shared WordPress design and collection boundaries', () => {
	it('exports only supported design values and rejects CSS injection', () => {
		const value = {
			version: 1,
			colors: { primary: '#123456', card: 'red;}</style><script>alert(1)</script>' },
			fonts: { body: 'system-ui, sans-serif', heading: 'serif; color: red' },
			metrics: { gap: 20, radius: 500, shadow: 'raised' }
		};
		const css = designDeclarations(value);
		expect(css).toContain('--primary:#123456');
		expect(css).toContain('--kb-gap:20px');
		expect(css).not.toContain('script');
		expect(css).not.toContain('--radius:');
		expect(css).not.toContain('color: red');
		expect(designDeclarations({ version: 2 })).toBe('');
	});
	it('accepts font library files but excludes executable CSS and HTML', () => {
		const face = {
			family: '"Open Sans"',
			src: 'https://cms.test/wp-content/uploads/fonts/open.woff2',
			weight: '100 900',
			style: 'normal'
		};
		expect(designFontFaces({ fontFaces: [face] })).toContain('@font-face');
		for (const bad of [
			{ ...face, src: 'https://cms.test/</style>' },
			{ ...face, family: 'x;src:url(x)' },
			{ ...face, weight: '400;}' },
			{ ...face, src: 'javascript:alert(1)' }
		])
			expect(designFontFaces({ fontFaces: [bad] })).toBe('');
	});
	it('preserves mixed manual ordering and rejects unsafe or duplicate cards', () => {
		const second = { ...item, id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', kind: 'jobs' };
		expect(decodeCollectionItems([second, item])).toEqual([second, item]);
		expect(decodeCollectionItems([item, item])).toBeNull();
		expect(decodeCollectionItems([{ ...item, imageUrl: 'javascript:alert(1)' }])).toBeNull();
		expect(decodeCollectionItems([{ ...item, kind: 'users' }])).toBeNull();
		expect(decodeCollectionItems([{ ...item, title: null }])).toBeNull();
		expect(collectionDate(item)).toBe('Apply by Jan 5, 2030');
	});
});
