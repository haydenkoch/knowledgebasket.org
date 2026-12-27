import { describe, expect, it } from 'vitest';

import {
	INTERNAL_FIELDS_BY_KIND as CHECKED_BY_KIND,
	INTERNAL_ITEM_FIELDS as CHECKED_FIELDS,
	UsageError,
	adminPathVariants,
	dataUrlFor,
	defaultPrivacyPatterns,
	guardOutcome,
	guardVerdict,
	legacyStorageUrls,
	maskSample,
	parseArgs,
	scanPrivacy,
	sitemapUrls,
	summarize,
	wrongHostUrls
} from '../scripts/launch-check.mjs';
import { INTERNAL_FIELDS_BY_KIND, INTERNAL_ITEM_FIELDS } from '../src/lib/server/public-item';

const base = 'https://kb.example.test';

/** SvelteKit's __data.json: devalue-flattened, keys point at indices in the same array. */
function dataJson(...items: Record<string, unknown>[]) {
	const pool: unknown[] = [{ items: 1 }, []];
	for (const item of items) {
		const node: Record<string, number> = {};
		for (const [key, value] of Object.entries(item)) {
			node[key] = pool.length;
			pool.push(value);
		}
		(pool[1] as number[]).push(pool.length);
		pool.push(node);
	}
	return JSON.stringify({ type: 'data', nodes: [{ type: 'data', data: pool, uses: {} }] });
}

const patterns = defaultPrivacyPatterns([/REHEARSAL-[0-9]+/]);
const failing = (hits: { severity: string; pattern: string }[]) =>
	hits.filter((h) => h.severity === 'fail').map((h) => h.pattern);

describe('launch check argument parsing', () => {
	it('reads flags, repeats and defaults', () => {
		const options = parseArgs(
			[
				'https://kb.example.test/some/path',
				'--hidden',
				'/events/x',
				'--hidden=/jobs/y',
				'--forbid',
				'a+b',
				'--insecure'
			],
			{}
		);
		expect(options.baseUrl).toBe(base);
		expect(options.hidden).toEqual(['/events/x', '/jobs/y']);
		expect(options.forbid[0].source).toBe('a+b');
		expect(options.insecure).toBe(true);
		expect(options.search).toEqual(['grant']);
		expect(options.maxPages).toBe(400);
		expect(options.concurrency).toBe(4);
		expect(options.expectPlatform).toBe('any');
	});

	it('falls back to the environment', () => {
		const options = parseArgs([], { LAUNCH_CHECK_BASE_URL: base, LAUNCH_CHECK_MAX_PAGES: '10' });
		expect(options.baseUrl).toBe(base);
		expect(options.maxPages).toBe(10);
	});

	it.each([
		[['ftp://kb.example.test']],
		[['file:///etc/passwd']],
		[[]],
		[[base, '--expect-platform', 'railway']],
		[[base, '--max-pages', '0']],
		[[base, '--bogus']],
		[[base, '--hidden', 'events/x']],
		[[base, '--forbid', '(']]
	])('rejects %j as a usage error', (argv) => {
		expect(() => parseArgs(argv, {})).toThrow(UsageError);
	});
});

describe('sitemap parsing', () => {
	it('reads page URLs and decodes entities', () => {
		const xml = `<?xml version="1.0"?><urlset><url><loc>${base}/</loc></url>
			<url><loc>${base}/events/a?x=1&amp;y=2</loc><lastmod>2026-01-01</lastmod></url></urlset>`;
		const parsed = sitemapUrls(xml, base);
		expect(parsed.pages).toEqual([`${base}/`, `${base}/events/a?x=1&y=2`]);
		expect(parsed.sitemaps).toEqual([]);
		expect(parsed.foreignOrigins).toEqual([]);
	});

	it('lists child sitemaps of an index', () => {
		const xml = `<sitemapindex><sitemap><loc>${base}/sitemap-1.xml</loc></sitemap></sitemapindex>`;
		expect(sitemapUrls(xml, base)).toMatchObject({
			pages: [],
			sitemaps: [`${base}/sitemap-1.xml`]
		});
	});

	it('moves another origin onto the base origin and reports it', () => {
		const xml = '<urlset><url><loc>https://www.real.example/jobs/a</loc></url></urlset>';
		const parsed = sitemapUrls(xml, 'https://preview.workers.dev');
		expect(parsed.pages).toEqual(['https://preview.workers.dev/jobs/a']);
		expect(parsed.foreignOrigins).toEqual(['https://www.real.example']);
	});
});

describe('data URLs', () => {
	it.each([
		[`${base}/`, `${base}/__data.json`],
		[base, `${base}/__data.json`],
		[`${base}/events`, `${base}/events/__data.json`],
		[`${base}/events/`, `${base}/events/__data.json`],
		[`${base}/search?q=grant#top`, `${base}/search/__data.json?q=grant`]
	])('%s -> %s', (page, data) => {
		expect(dataUrlFor(page)).toBe(data);
	});
});

describe('masking', () => {
	it('keeps only a hint of an email or value', () => {
		expect(maskSample('private@person.test')).toBe('pr***@p***.test');
		expect(maskSample('a@b')).toBe('a***@b***');
		expect(maskSample('staff-note-1234')).toBe('st***(15 chars)');
		expect(maskSample('abc')).toBe('***');
	});
});

describe('privacy scan', () => {
	it('checks every internal item field the app strips', () => {
		expect(CHECKED_FIELDS).toEqual([...INTERNAL_ITEM_FIELDS]);
		expect(CHECKED_BY_KIND).toEqual(INTERNAL_FIELDS_BY_KIND);
	});

	it("counts a kind's hidden fields only on that kind", () => {
		const body = dataJson(
			{ coil: 'jobs', address: '12 Hidden Road' },
			{ coil: 'events', address: '1 Public Square' },
			{ coil: 'funding', contactPhone: '555-0100' },
			{ coil: 'toolbox', categories: [] }
		);
		const expected = ['key:contactPhone', 'key:address'];
		expect(failing(scanPrivacy(body, `${base}/__data.json`, patterns)).sort()).toEqual(
			expected.sort()
		);
		const html = `<script>({items:[{coil:"jobs",address:"12 Hidden Road"},{coil:"events",address:"1 Public Square"},{coil:"toolbox",categories:[]}]})</script>`;
		expect(failing(scanPrivacy(html, `${base}/`, patterns))).toEqual(['key:address']);
	});

	it('flags event contacts and staff notes in __data.json without exposing them', () => {
		const body = dataJson({
			coil: 'events',
			title: 'Gathering',
			contactEmail: 'private@person.test',
			adminNotes: 'call back'
		});
		const hits = scanPrivacy(body, `${base}/events/__data.json`, patterns);
		expect(failing(hits)).toEqual(['key:contactEmail', 'key:adminNotes']);
		expect(JSON.stringify(hits)).not.toContain('private@person.test');
		expect(JSON.stringify(hits)).not.toContain('call back');
		expect(hits.find((h) => h.pattern === 'key:contactEmail')?.sample).toBe('pr***@p***.test');
	});

	it('exempts the funding contact wherever funding items appear', () => {
		const body = dataJson(
			{ coil: 'funding', contactEmail: 'grants@fund.test' },
			{ coil: 'events', contactEmail: null }
		);
		expect(failing(scanPrivacy(body, `${base}/o/some-org/__data.json`, patterns))).toEqual([]);
		const html = `<script>kit.start(app, el, { data: [null,{type:"data",data:{items:[
			{id:"1",coil:"funding",organization:{name:"Org"},contactEmail:"grants@fund.test"},
			{id:"2",coil:"events",contactName:void 0}]}}] })</script>`;
		expect(failing(scanPrivacy(html, `${base}/funding/x`, patterns))).toEqual([]);
	});

	it('does not let a nested funding object exempt an event in HTML', () => {
		const html = `<script>({items:[{coil:"events",related:{coil:"funding"},contactPhone:"555-0100"}]})</script>`;
		expect(failing(scanPrivacy(html, `${base}/events/x`, patterns))).toEqual(['key:contactPhone']);
	});

	it('flags internal fields even on funding pages', () => {
		const body = dataJson({ coil: 'funding', submitterEmail: 'someone@person.test' });
		expect(failing(scanPrivacy(body, `${base}/funding/x/__data.json`, patterns))).toEqual([
			'key:submitterEmail'
		]);
	});

	it('applies --forbid patterns and reports emails as warnings', () => {
		const hits = scanPrivacy(
			'<p>REHEARSAL-42 write to hello@site.test, see logo@2x.png</p>',
			`${base}/about`,
			patterns
		);
		expect(failing(hits)).toEqual(['forbid:REHEARSAL-[0-9]+']);
		const emails = hits.filter((h) => h.severity === 'warn');
		expect(emails.map((h) => h.sample)).toEqual(['he***@s***.test']);
	});
});

describe('legacy storage links', () => {
	it('finds object-storage URLs on other hosts only', () => {
		const body = `<img src="https://minio.old.example/kb-uploads/a.png">
			<img src="https://bucket.up.railway.app/b.jpg"><img src="${base}/uploads/c.png">
			<a href="https://cdn.other.example/kb-uploads/d.png">`;
		expect(legacyStorageUrls(body, base)).toEqual([
			'https://minio.old.example/kb-uploads/a.png',
			'https://bucket.up.railway.app/b.jpg',
			'https://cdn.other.example/kb-uploads/d.png'
		]);
	});
});

describe('wrong host', () => {
	it('lists canonical, og:url and upload links on another host', () => {
		const body = `<link rel="canonical" href="https://www.kb.example.test/events"/>
			<meta property="og:url" content="${base}/events"/>
			<img src="${base}/uploads/a.png"><img src="https://old.example/uploads/b.png">
			<a href="https://elsewhere.example/about">`;
		expect(wrongHostUrls(body, base)).toEqual([
			'https://www.kb.example.test/events',
			'https://old.example/uploads/b.png'
		]);
		expect(wrongHostUrls(`<link rel="canonical" href="${base}/"/>`, base)).toEqual([]);
	});
});

describe('admin guard probes', () => {
	it('builds raw encoded spellings of an admin path', () => {
		expect(adminPathVariants('/admin/events').map((v: { path: string }) => v.path)).toEqual([
			'/%61dmin/events',
			'/%41dmin/events',
			'/ADMIN/events',
			'/admin%2Fevents',
			'//admin/events',
			'/./admin/events'
		]);
		expect(adminPathVariants('/admin').map((v: { path: string }) => v.path)).toEqual([
			'/%61dmin',
			'/%41dmin',
			'/ADMIN',
			'//admin',
			'/./admin'
		]);
		expect(() => adminPathVariants('/events')).toThrow();
	});

	it('only counts login redirects, denials and data-free JSON as blocked', () => {
		expect(guardOutcome(303, '/auth/login?redirect=%2Fadmin', '', false)).toBe('blocked');
		expect(guardOutcome(404, '', '', false)).toBe('blocked');
		expect(guardOutcome(200, '', '<html>', false)).toBe('open');
		expect(guardOutcome(308, '/admin', '', false)).toBe('open');
		expect(
			guardOutcome(200, '', '{"type":"redirect","location":"/auth/login?redirect=x"}', true)
		).toBe('blocked');
		expect(guardOutcome(200, '', '{"type":"data","nodes":[]}', true)).toBe('open');
	});
});

describe('admin guard verdict', () => {
	const login = (path: string) => `/auth/login?redirect=${encodeURIComponent(path)}`;

	it('accepts answers that come from the guard or from no route at all', () => {
		expect(guardVerdict('/admin/events', 303, login('/admin/events'), '', false)).toBe('guard');
		expect(guardVerdict('/admin/events', 303, login('/%61dmin/events'), '', false)).toBe('guard');
		expect(guardVerdict('/admin/events', 303, login('/admin%2Fevents'), '', false)).toBe('guard');
		expect(guardVerdict('/admin/events', 404, '', '', false)).toBe('guard');
		expect(guardVerdict('/admin/events', 308, '/admin/events', '', false)).toBe('guard');
		expect(
			guardVerdict(
				'/admin/events/__data.json',
				200,
				'',
				JSON.stringify({ type: 'redirect', location: login('/admin/events') }),
				true
			)
		).toBe('guard');
	});

	it('flags a request that got past the guard and was stopped later', () => {
		// The admin layout sends every signed-out visitor to login with redirect=/admin.
		expect(guardVerdict('/admin/events', 303, login('/admin'), '', false)).toBe('later');
		expect(guardVerdict('/admin/events/export', 403, '', 'Forbidden', false)).toBe('later');
		expect(
			guardVerdict(
				'/admin/events/__data.json',
				200,
				'',
				JSON.stringify({ type: 'redirect', location: login('/admin') }),
				true
			)
		).toBe('later');
	});

	it('flags admin content served to a signed-out visitor', () => {
		expect(guardVerdict('/admin/events', 200, '', '<html>', false)).toBe('open');
		expect(guardVerdict('/admin/events', 308, '/elsewhere', '', false)).toBe('open');
	});
});

describe('summary', () => {
	it('exits 1 on any FAIL and 0 otherwise', () => {
		const ok = [{ status: 'PASS' }, { status: 'WARN' }, { status: 'SKIP' }, { status: 'INFO' }];
		expect(summarize(ok)).toEqual({ passed: 1, failed: 0, warnings: 1, skipped: 1, exitCode: 0 });
		expect(summarize([...ok, { status: 'FAIL' }]).exitCode).toBe(1);
	});
});
