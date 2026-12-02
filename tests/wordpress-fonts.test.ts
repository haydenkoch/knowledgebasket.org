import { describe, expect, it, vi } from 'vitest';
vi.mock('$env/dynamic/private', () => ({
	env: {
		CMS_ADMIN_URL: 'https://cms.example.test/wp-admin/',
		CMS_INTERNAL_URL: 'http://127.0.0.1:8089'
	}
}));
import { localWordPressFontSource, fontSourceId } from '../src/lib/server/wordpress-fonts';
import { designFontFaces } from '../src/lib/data/wordpress-design';
import { HOMEPAGE_SEARCH_DEFAULTS } from '../src/lib/data/wordpress-homepage';
import schema from '../infra/wordpress/blocks/homepage-search/block.json';
describe('WordPress font delivery and browser defaults', () => {
	it('proxies only registered font-directory URLs from the configured CMS', () => {
		const source = 'https://cms.example.test/wp-content/uploads/fonts/example.woff2';
		expect(localWordPressFontSource(source)?.href).toBe(
			'http://127.0.0.1:8089/wp-content/uploads/fonts/example.woff2'
		);
		for (const url of [
			'http://169.254.169.254/font.woff2',
			'https://evil.test/wp-content/uploads/fonts/a.woff2',
			'https://cms.example.test/wp-content/uploads/fonts/../private.woff2',
			'https://cms.example.test/wp-content/uploads/fonts/%2e%2e/private.woff2',
			'https://cms.example.test/wp-content/uploads/fonts/a.php',
			'https://cms.example.test/wp-content/uploads/fonts/%2fsecrets.woff2'
		])
			expect(localWordPressFontSource(url)).toBeNull();
		const path = '/assets/fonts/' + fontSourceId(source);
		expect(path).toMatch(/^\/assets\/fonts\/[a-f0-9]{64}$/);
		expect(
			designFontFaces({
				fontFaces: [{ family: 'Example', src: path, weight: '400', style: 'normal' }]
			})
		).toContain(path);
	});
	it('keeps browser-safe search defaults aligned with the saved block contract', () => {
		expect(HOMEPAGE_SEARCH_DEFAULTS).toEqual(
			Object.fromEntries(
				Object.entries(schema.attributes).map(([key, value]) => [key, value.default])
			)
		);
	});
});
