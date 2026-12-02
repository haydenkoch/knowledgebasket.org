import { afterEach, describe, expect, it, vi } from 'vitest';
import hero from '../infra/wordpress/blocks/homepage-hero/block.json';
import events from '../infra/wordpress/blocks/homepage-events/block.json';
import funding from '../infra/wordpress/blocks/homepage-funding/block.json';
import organization from '../infra/wordpress/blocks/homepage-organization/block.json';
import search from '../infra/wordpress/blocks/homepage-search/block.json';

vi.mock('$env/dynamic/private', () => ({
	env: {
		CMS_INTERNAL_URL: 'http://127.0.0.1:8089',
		CMS_SECRET: 'local-homepage-test-secret-with-32-characters'
	}
}));
vi.mock('$lib/server/events', () => ({ queryEventsForHomepage: vi.fn() }));
vi.mock('$lib/server/funding', () => ({ queryFundingForHomepage: vi.fn() }));
vi.mock('$lib/server/wordpress-content', () => ({ wordpressPage: vi.fn() }));

import {
	decodeWordPressHomepage,
	readWordPressHomepage,
	resolveWordPressHomepage
} from '../src/lib/server/wordpress-homepage';
import { queryEventsForHomepage } from '../src/lib/server/events';
import { queryFundingForHomepage } from '../src/lib/server/funding';
import { wordpressPage } from '../src/lib/server/wordpress-content';

function block(
	type: string,
	definition: { attributes: Record<string, { default: unknown }> },
	id: number
) {
	return {
		id: `block-${id}`,
		type,
		attributes: Object.fromEntries(
			Object.entries(definition.attributes).map(([key, value]) => [key, value.default])
		)
	};
}
const envelope = (
	blocks = [block('hero', hero, 0), block('events', events, 1), block('funding', funding, 2)]
) => ({ version: 1, page: { blocks } });
afterEach(() => {
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe('WordPress homepage boundary', () => {
	it('validates image positions, pattern controls, selected stats and independent search', () => {
		const layout = envelope([block('hero', hero, 0), block('search', search, 1)]);
		Object.assign(layout.page.blocks[0].attributes, {
			searchMode: 'separate',
			imagePositionX: 0.2,
			imagePositionY: 0.8,
			patternX: 10,
			patternY: -80,
			statKinds: ['jobs', 'events']
		});
		expect(decodeWordPressHomepage(layout)?.blocks[0]).toMatchObject({
			attributes: { imagePositionX: 0.2, statKinds: ['jobs', 'events'], searchMode: 'separate' }
		});
		for (const [key, value] of [
			['imagePositionX', -0.1],
			['imagePositionY', 1.1],
			['imagePositionX', Infinity],
			['patternX', 101],
			['patternY', -201],
			['patternScale', 500],
			['patternOpacity', '12'],
			['statKinds', ['events', 'events']],
			['statKinds', ['private']],
			['statKinds', 'events']
		] as const) {
			const bad = structuredClone(layout);
			bad.page.blocks[0].attributes[key] = value;
			expect(() => decodeWordPressHomepage(bad)).toThrow();
		}
		layout.page.blocks[0].attributes.statKinds = [];
		expect(decodeWordPressHomepage(layout)?.blocks[0]).toMatchObject({
			attributes: { statKinds: [] }
		});
		layout.page.blocks.push(block('search', search, 2));
		expect(() => decodeWordPressHomepage(layout)).toThrow();
	});
	it('rejects unsupported versions, arbitrary blocks, duplicate IDs and misplaced heroes', () => {
		for (const value of [
			{ ...envelope(), version: 2 },
			envelope([block('query', events, 0)]),
			envelope([block('hero', hero, 0), block('hero', hero, 1)]),
			envelope([block('events', events, 0), block('hero', hero, 1)]),
			envelope([block('hero', hero, 0), block('events', events, 0)])
		])
			expect(() => decodeWordPressHomepage(value)).toThrow();
		expect(decodeWordPressHomepage({ version: 1, page: null })).toBeNull();
	});
	it('rejects unsafe image URLs and unbounded collections, and strips executable HTML', () => {
		for (const imageUrl of [
			'javascript:alert(1)',
			'//example.test/image.jpg',
			'data:image/svg+xml,test'
		]) {
			const value = envelope();
			value.page.blocks[0].attributes.imageUrl = imageUrl;
			expect(() => decodeWordPressHomepage(value)).toThrow();
		}
		const value = envelope();
		value.page.blocks[1].attributes.limit = 99999;
		expect(() => decodeWordPressHomepage(value)).toThrow();
		const safe = decodeWordPressHomepage({
			version: 1,
			page: {
				blocks: [
					block('hero', hero, 0),
					{
						id: 'block-1',
						type: 'content',
						html: '<p onclick="alert(1)">Hello</p><script>alert(1)</script>'
					}
				]
			}
		});
		expect(safe?.blocks[1]).toEqual({ id: 'block-1', type: 'content', html: '<p>Hello</p>' });
	});
	it('sends preview credentials only in a signed server request and fails closed on access denial', async () => {
		const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
		vi.stubGlobal('fetch', fetcher);
		await expect(readWordPressHomepage(true)).rejects.toMatchObject({ status: 401 });
		expect(fetcher).not.toHaveBeenCalled();
		await expect(readWordPressHomepage(true, 'private-session-cookie')).rejects.toMatchObject({
			status: 403
		});
		const [url, options] = fetcher.mock.calls[0];
		expect(url.href).not.toContain('private-session');
		expect(options).toMatchObject({
			method: 'POST',
			cache: 'no-store',
			redirect: 'error',
			body: JSON.stringify({ cookie: 'private-session-cookie' })
		});
		expect(options.headers['x-kb-signature']).toMatch(/^[a-f0-9]{64}$/);
	});
	it('does not substitute old layouts when the CMS fails', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
		await expect(readWordPressHomepage()).rejects.toMatchObject({ status: 503 });
	});
	it('filters featured records before applying the limit and removes unavailable organization data', async () => {
		vi.mocked(queryEventsForHomepage).mockResolvedValue([]);
		vi.mocked(queryFundingForHomepage).mockResolvedValue([
			{ id: 'ordinary', featured: false },
			{ id: 'selected', featured: true }
		] as Awaited<ReturnType<typeof queryFundingForHomepage>>);
		vi.mocked(wordpressPage).mockResolvedValue({ items: [], total: 0, pages: 0 });
		const org = block('organization', organization, 3);
		org.attributes.organizationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
		const value = envelope();
		value.page.blocks[2].attributes.limit = 1;
		value.page.blocks.push(org);
		const page = await resolveWordPressHomepage(decodeWordPressHomepage(value)!);
		expect(page.blocks[2]).toMatchObject({ type: 'funding', items: [{ id: 'selected' }] });
		expect(page.blocks[3]).toMatchObject({
			attributes: { organizationId: '' },
			organization: null
		});
	});
});
