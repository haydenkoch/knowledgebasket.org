import { describe, expect, it, vi } from 'vitest';
import { fieldLinks } from '../scripts/lib/media-policy.mjs';

vi.mock('$env/dynamic/public', () => ({
	env: { PUBLIC_ASSET_BASE_URL: 'https://assets.example.com/kb-uploads' }
}));

const { getSetting } = vi.hoisted(() => ({ getSetting: vi.fn() }));
vi.mock('../src/lib/server/settings', () => ({ getSetting, setSetting: vi.fn() }));

import { getHomepageLiveConfig } from '../src/lib/server/homepage';
import type { HomepageSectionConfig } from '../src/lib/data/homepage';

const IMAGE = 'https://kb.example.com/uploads/homepage/hero.png';
const LINK = 'https://kb.example.com/uploads/homepage/flyer.pdf';
const image = { id: 'hero', source: 'image', visible: true, imageUrl: IMAGE, imageHref: LINK };

/** The image and link the page draws from the config the page parser returns. */
async function pageLinks(raw: string) {
	getSetting.mockResolvedValue(raw);
	const config = await getHomepageLiveConfig();
	const links: string[] = [];
	const visit = (section: HomepageSectionConfig) => {
		if (section.visible === false) return;
		if (section.source === 'image' && section.imageUrl) {
			links.push(section.imageUrl);
			if (section.imageHref) links.push(section.imageHref);
		}
		for (const child of section.children ?? []) visit(child);
	};
	for (const section of config.sections) visit(section);
	return links;
}

// Review 5 round 2: a malformed legacy setting made the page fall back to its default homepage
// while the publishing policy skipped the bad entry and still published the sibling image.
const malformed: Record<string, unknown> = {
	'a null section': { sections: [image, null] },
	'a null container child': {
		sections: [image, { id: 'box', source: 'container', children: [null] }]
	},
	'a null item in a featured section': {
		sections: [image, { id: 'pick', source: 'featured', items: [null] }]
	},
	'a null item in a featured child': {
		sections: [
			{ id: 'box', source: 'container', children: [image, { source: 'featured', items: [null] }] }
		]
	},
	'a null top-level featured entry': { featured: [null], sections: [image] }
};

describe('the homepage media policy reads the live setting the way the page does', () => {
	it.each(Object.entries(malformed))('publishes nothing the page hides: %s', async (_, value) => {
		const raw = JSON.stringify(value);
		expect(await pageLinks(raw)).toEqual([]);
		expect(fieldLinks('homepage', raw)).toEqual([]);
	});

	it('publishes what the page shows from a well-formed setting', async () => {
		const raw = JSON.stringify({
			featured: [{ coil: 'events', itemId: 'e1' }, 'stray'],
			sections: [image, 7, { id: 'box', source: 'container', children: [{ ...image, id: 'c' }] }]
		});
		expect(await pageLinks(raw)).toEqual([IMAGE, LINK, IMAGE, LINK]);
		expect(fieldLinks('homepage', raw)).toEqual([IMAGE, LINK, IMAGE, LINK]);
	});
});
