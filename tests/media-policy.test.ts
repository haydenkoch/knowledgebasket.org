import { getTableColumns, getTableName, isTable } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, describe, expect, it, vi } from 'vitest';
import * as schema from '$lib/server/db/schema';
import {
	avatarOwnerPrefix,
	candidateQuery,
	exposedInOldBucket,
	isPublicKey,
	policyHostMatcher,
	PUBLISHING_SOURCES,
	publishedKeys,
	readPublishedKeys
} from '../scripts/lib/media-policy.mjs';

vi.mock('$lib/server/auth', () => ({ auth: { api: { getSession: vi.fn(async () => null) } } }));

// Review 4, P1-A: plain text (an organization's About, a description typed as text) made a
// private file public. Only these typed media fields of visible records publish a file.
const hosts = policyHostMatcher({ siteOrigin: 'https://kb.example.com' });
const source = (name: string) => PUBLISHING_SOURCES.find((entry) => entry.name === name)!;
const keys = (name: string, row: Record<string, unknown>) => [
	...publishedKeys(source(name), row, hosts)
];

describe('fields that may publish a file', () => {
	it('publishes from a single link field', () => {
		expect(keys('events', { image_url: 'https://kb.example.com/uploads/events/a.png' })).toEqual([
			'events/a.png'
		]);
		expect(keys('toolbox', { file_url: '/uploads/toolbox/guide%20v2.pdf' })).toEqual([
			'toolbox/guide v2.pdf'
		]);
		expect(keys('red-pages', { logo_url: '//kb.example.com/uploads/red-pages/logo.png' })).toEqual([
			'red-pages/logo.png'
		]);
		expect(keys('brand', { value: '/uploads/events/logo.png' })).toEqual(['events/logo.png']);
	});

	it('publishes from an image list', () => {
		expect(
			keys('jobs', {
				image_urls: ['/uploads/jobs/1.png', 'https://kb.example.com/uploads/jobs/2.png']
			})
		).toEqual(['jobs/1.png', 'jobs/2.png']);
	});

	it('publishes rich text images and links only', () => {
		expect(
			keys('funding', {
				description:
					'<p><img src="/uploads/funding/map.png"> <a href="/uploads/funding/form.pdf">Form</a> /uploads/funding/text.pdf</p>'
			})
		).toEqual(['funding/map.png', 'funding/form.pdf']);
	});

	// Review 5: a hidden section, or a field its type never shows, published its file.
	it('publishes only what the live homepage shows', () => {
		const config = JSON.stringify({
			sections: [
				{
					source: 'image',
					imageUrl: '/uploads/events/hero.png',
					imageHref: '/uploads/events/hero.pdf',
					content: '<img src="/uploads/events/image-content.png">'
				},
				{
					source: 'richtext',
					content: '<p><img src="/uploads/events/inline.png"> /uploads/events/typed.png</p>',
					imageUrl: '/uploads/events/richtext-image.png'
				},
				{ source: 'image', visible: false, imageUrl: '/uploads/events/hidden.png' },
				{ source: 'image', imageUrl: '', imageHref: '/uploads/events/link-without-image.pdf' },
				{
					source: 'events',
					imageUrl: '/uploads/events/list.png',
					content: '<img src="/uploads/events/list.png">'
				},
				{
					source: 'container',
					imageUrl: '/uploads/events/container.png',
					children: [
						{
							source: 'image',
							imageUrl: '/uploads/jobs/child.png',
							body: '/uploads/jobs/body.png'
						},
						{ content: '<a href="/uploads/jobs/child.pdf">Form</a>' },
						{ source: 'image', visible: false, imageUrl: '/uploads/jobs/hidden-child.png' },
						{ source: 'image', imageHref: '/uploads/jobs/child-link-without-image.pdf' },
						{
							source: 'container',
							children: [{ source: 'image', imageUrl: '/uploads/jobs/nested.png' }]
						}
					]
				},
				{
					source: 'container',
					visible: false,
					children: [{ source: 'image', imageUrl: '/uploads/jobs/hidden-parent.png' }]
				}
			]
		});
		expect(keys('homepage', { value: config }).sort()).toEqual([
			'events/hero.pdf',
			'events/hero.png',
			'events/inline.png',
			'jobs/child.pdf',
			'jobs/child.png'
		]);
	});

	it('publishes a profile photo only as its owner’s', () => {
		const own = `${avatarOwnerPrefix('u1')}a.png`;
		const other = `${avatarOwnerPrefix('u2')}a.png`;
		expect(keys('avatars', { id: 'u1', image: `/uploads/${own}` })).toEqual([own]);
		expect(keys('avatars', { id: 'u1', image: `/uploads/${other}` })).toEqual([]);
		expect(keys('avatars', { id: 'u1', image: '/uploads/avatars/legacy.png' })).toEqual([
			'avatars/legacy.png'
		]);
	});

	it('publishes nothing from text, other folders, other hosts or other spellings', () => {
		const description = [
			'<p>https://kb.example.com/uploads/events/typed.png</p>',
			'<img src="/uploads/toolbox/other-folder.png">',
			'<img src="/uploads/avatars/photo.png">',
			'<img src="https://elsewhere.example/uploads/events/host.png">',
			'<img src="//kb.example.com/uploads/events/relative.png">',
			'<img src="/uploads/events/caf%C3%A9 x.png">',
			'<a href="/uploads/events/e&#118;il.png">x</a>'
		].join('');
		expect(keys('events', { description })).toEqual([]);
		expect(keys('events', { title: '/uploads/events/title.png' })).toEqual([]);
		expect(keys('avatars', { id: 'u1', image: '/uploads/events/a.png' })).toEqual([]);
	});

	it('lists every field that may publish, and no other column of any table', () => {
		const publishing = PUBLISHING_SOURCES.flatMap((entry) =>
			Object.keys(entry.fields).map((column) => `${entry.table}.${column}`)
		);
		expect([...new Set(publishing)].sort()).toEqual([
			'events.description',
			'events.image_url',
			'events.image_urls',
			'funding.description',
			'funding.image_url',
			'funding.image_urls',
			'jobs.application_instructions',
			'jobs.benefits',
			'jobs.description',
			'jobs.image_url',
			'jobs.image_urls',
			'jobs.qualifications',
			'red_pages_businesses.description',
			'red_pages_businesses.image_url',
			'red_pages_businesses.image_urls',
			'red_pages_businesses.logo_url',
			'site_settings.value',
			'toolbox_resources.body',
			'toolbox_resources.description',
			'toolbox_resources.file_url',
			'toolbox_resources.image_url',
			'toolbox_resources.image_urls',
			'user.image'
		]);
		// Every other column of every table, holding a link a field above would publish, publishes
		// nothing: the sources read only their listed fields.
		const link = '<img src="/uploads/events/x.png"> /uploads/events/x.png';
		for (const table of Object.values(schema).filter((value) => isTable(value))) {
			const name = getTableName(table);
			const row = Object.fromEntries(
				Object.values(getTableColumns(table)).map((column) => [column.name, link])
			);
			for (const entry of PUBLISHING_SOURCES) {
				if (entry.table !== name) continue;
				const unlisted = Object.fromEntries(
					Object.entries(row).filter(([column]) => !(column in entry.fields))
				);
				expect(keys(entry.name, unlisted), `${name} unlisted columns`).toEqual([]);
			}
		}
		const tables = new Set(PUBLISHING_SOURCES.map((entry) => entry.table));
		expect(tables.has('organizations')).toBe(false);
		expect(tables.has('venues')).toBe(false);
	});
});

describe('old bucket check', () => {
	it('lists every non-public object, including ones only the old site had', () => {
		expect(
			exposedInOldBucket(
				['events/public.png', 'events/old-only-pending.png', 'organizations/logo.png', 'x/y'],
				new Set(['events/public.png'])
			)
		).toEqual(['events/old-only-pending.png', 'x/y']);
	});
});

// Review 4, P1-B: the copy back to the old site and the Worker's file route each had their own
// rule. Both now call the policy; this feeds them the same rows and fails if they ever disagree.
describe.runIf(Boolean(process.env.DATABASE_URL))('Worker and copy agree', () => {
	const marker = crypto.randomUUID();
	const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
	const created: Array<[string, string]> = [];

	afterAll(async () => {
		for (const [table, id] of created)
			await sql.unsafe(`delete from "${table}" where id = $1`, [id]);
		await sql.end({ timeout: 5 });
	});

	async function insert(table: string, values: Record<string, unknown>) {
		const [row] = await sql`insert into ${sql(table)} ${sql(values)} returning id`;
		created.push([table, row.id]);
		return row.id as string;
	}

	it('makes the same files public', async () => {
		const k = (folder: string, name: string) => `${folder}/${name}-${marker}.png`;
		const expected = {
			[k('events', 'image')]: true,
			[k('events', 'list')]: true,
			[k('events', 'inline')]: true,
			[k('events', 'typed')]: false,
			[k('events', 'pending')]: false,
			[k('events', 'from-about')]: false,
			[k('events', 'from-venue')]: false,
			[k('toolbox', 'in-event')]: false,
			[k('jobs', 'benefit')]: true,
			[k('funding', 'closed-unpublished')]: false,
			[k('toolbox', 'file')]: true,
			[k('red-pages', 'logo')]: true,
			[`resources/${marker}.pdf`]: true,
			[`${avatarOwnerPrefix(marker)}own.png`]: true,
			[`${avatarOwnerPrefix('someone-else')}${marker}.png`]: false,
			[k('avatars', 'banned')]: false
		};
		const url = (key: string) => `https://kb.example.com/uploads/${key}`;
		const slug = (name: string) => `${name}-${marker}`;
		await insert('events', {
			slug: slug('e1'),
			title: 'E1',
			start_date: '2099-06-10T18:00:00.000Z',
			status: 'published',
			image_url: url(k('events', 'image')),
			image_urls: sql.json([`/uploads/${k('events', 'list')}`]),
			description: `<p><img src="/uploads/${k('events', 'inline')}"> ${url(k('events', 'typed'))} <img src="/uploads/${k('toolbox', 'in-event')}"> <a href="/resources/${marker}.pdf">PDF</a></p>`
		});
		await insert('events', {
			slug: slug('e2'),
			title: 'E2',
			start_date: '2099-06-10T18:00:00.000Z',
			status: 'pending',
			image_url: url(k('events', 'pending'))
		});
		await insert('organizations', {
			slug: slug('o'),
			name: 'O',
			description: `<img src="/uploads/${k('events', 'from-about')}">`
		});
		await insert('venues', {
			slug: slug('v'),
			name: 'V',
			description: `<img src="/uploads/${k('events', 'from-venue')}">`
		});
		await insert('jobs', {
			slug: slug('j'),
			title: 'J',
			status: 'published',
			benefits: `<a href="/uploads/${k('jobs', 'benefit')}">Benefits</a>`
		});
		await insert('funding', {
			slug: slug('f'),
			title: 'F',
			status: 'closed',
			image_url: url(k('funding', 'closed-unpublished'))
		});
		await insert('toolbox_resources', {
			slug: slug('t'),
			title: 'T',
			resource_type: 'guide',
			status: 'published',
			file_url: `/uploads/${k('toolbox', 'file')}`
		});
		await insert('red_pages_businesses', {
			slug: slug('r'),
			name: 'R',
			status: 'published',
			logo_url: `//kb.example.com/uploads/${k('red-pages', 'logo')}`
		});
		const owner = marker;
		await insert('user', {
			id: owner,
			name: 'Owner',
			email: `${owner}@example.test`,
			image: `/uploads/${avatarOwnerPrefix(marker)}own.png`
		});
		await insert('user', {
			id: crypto.randomUUID(),
			name: 'Pointer',
			email: `p-${marker}@example.test`,
			image: `/uploads/${avatarOwnerPrefix('someone-else')}${marker}.png`
		});
		await insert('user', {
			id: crypto.randomUUID(),
			name: 'Banned',
			email: `b-${marker}@example.test`,
			banned: true,
			image: `/uploads/${k('avatars', 'banned')}`
		});

		const { isPublishedMedia } = await import('$lib/server/media-access');
		const { getPublicAssetBaseUrl } = await import('$lib/config/public-assets');
		let assetBaseUrl: string | null = null;
		try {
			assetBaseUrl = getPublicAssetBaseUrl();
		} catch {
			assetBaseUrl = null;
		}
		const copyHosts = policyHostMatcher({ assetBaseUrl, siteOrigin: 'https://kb.example.com' });
		const copied = await sql.begin('read only', (tx) => readPublishedKeys(tx, copyHosts));
		for (const [key, isPublic] of Object.entries(expected)) {
			const worker = await isPublishedMedia(key, 'https://kb.example.com');
			expect({ key, worker, copy: copied.has(key) }).toEqual({
				key,
				worker: isPublic,
				copy: isPublic
			});
			// The narrowed lookup, given every row instead, decides the same.
			const everyRow = await isPublicKey(
				key,
				async () => (await sql.unsafe(candidateQuery(PUBLISHING_SOURCES))) as never,
				copyHosts
			);
			expect(everyRow, key).toBe(isPublic);
		}
	});
});
