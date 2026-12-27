import { describe, expect, it } from 'vitest';
import { rewriteLegacyLocalObjectStorageUrl } from '$lib/config/public-assets-core';
import {
	collectStoredKeys,
	objectKeyFromStoredUrl,
	storageHostMatcher
} from '../scripts/lib/bucket-copy-plan.mjs';
import { rewriteEmbeddedLegacyUrls } from '../scripts/lib/legacy-asset-rewrite';
import { fieldLinks } from '../scripts/lib/media-policy.mjs';

// Review 4, P2-D: the copy read protocol-relative links on the old host as stored files, but the
// link rewrite only parsed absolute ones, so those links kept pointing at the old host and never
// entered the change journal. Both now use parseStoredUrl; these fixtures feed both.
const legacyHosts = ['old-bucket.example.com'];
const baseUrl = 'https://kb.example.com/uploads';
const copyHosts = storageHostMatcher(['kb.example.com', ...legacyHosts]);
const newHost = storageHostMatcher(['kb.example.com']);

const OLD_LINKS: Array<[string, string]> = [
	['https://old-bucket.example.com/kb-uploads/events/a.png', 'events/a.png'],
	['//old-bucket.example.com/kb-uploads/events/b.png', 'events/b.png'],
	['//old-bucket.example.com/uploads/jobs/c%20d.png?v=2#top', 'jobs/c d.png'],
	['http://localhost:9000/kb-uploads/funding/e.png', 'funding/e.png'],
	['//192.168.1.20:9000/uploads/toolbox/f.pdf', 'toolbox/f.pdf'],
	['http://minio.local/resources/guides/g.pdf', 'resources/guides/g.pdf'],
	['https://OLD-BUCKET.example.com/uploads/red-pages/h.png', 'red-pages/h.png']
];

const NOT_OURS = [
	'https://elsewhere.example.org/uploads/events/x.png',
	'//elsewhere.example.org/kb-uploads/events/x.png',
	'https://old-bucket.example.com/other/events/x.png',
	'/uploads/events/already-relative.png'
];

describe('one stored-link parser for the copy and the rewrite', () => {
	it.each(OLD_LINKS)('rewrites %s to the key the copy reads', (link, key) => {
		expect(objectKeyFromStoredUrl(link, copyHosts)).toBe(key);
		const rewritten = rewriteLegacyLocalObjectStorageUrl(link, { baseUrl, legacyHosts });
		expect(rewritten).not.toBeNull();
		expect(rewritten!.startsWith(`${baseUrl}/`)).toBe(true);
		expect(objectKeyFromStoredUrl(rewritten, newHost)).toBe(key);
	});

	it.each(NOT_OURS)('leaves %s alone', (link) => {
		expect(rewriteLegacyLocalObjectStorageUrl(link, { baseUrl, legacyHosts })).toBeNull();
	});

	it('rewrites every old link the copy finds in rich text, and only those', () => {
		const html = [
			...OLD_LINKS.map(([link]) => `<p><img src="${link}"> see ${link}.</p>`),
			...NOT_OURS.map((link) => `<a href="${link}">x</a>`)
		].join('\n');
		const found = collectStoredKeys(html, new Set(), copyHosts);
		const { value, changes } = rewriteEmbeddedLegacyUrls(html, { baseUrl, legacyHosts });
		expect(changes).toBe(OLD_LINKS.length * 2);
		const text = String(value);
		for (const [link] of OLD_LINKS) expect(text).not.toContain(link);
		for (const link of NOT_OURS) expect(text).toContain(link);
		// The rewritten text names the same stored files, now on the site's own host.
		expect(collectStoredKeys(text, new Set(), newHost)).toEqual(found);
		expect(text).toContain(`${baseUrl}/jobs/c%20d.png?v=2#top.`);
	});

	// Review 5 round 2: a job's Benefits link to a file named with parentheses or an escaped
	// character. The copy and the rewrite stopped at the first parenthesis and read `&amp;` as
	// written; the policy reads the whole decoded attribute. All three must read the same file.
	it('reads a link with parentheses or escaped characters the way the page does', () => {
		const html = [
			'<p><a href="https://old-bucket.example.com/uploads/jobs/benefits%20(1).pdf">Benefits</a></p>',
			"<p><a href='https://old-bucket.example.com/uploads/jobs/Tom &amp; Jerry (2).pdf'>Plan</a></p>",
			'<p><img src="https://old-bucket.example.com/uploads/jobs/chart&#40;3&#x29;.png"></p>',
			'<p><a href=https://old-bucket.example.com/uploads/jobs/raw(4).pdf>Raw</a></p>'
		].join('');
		const files = [
			'jobs/benefits (1).pdf',
			'jobs/Tom & Jerry (2).pdf',
			'jobs/chart(3).png',
			'jobs/raw(4).pdf'
		];
		const policyKeys = (text: string, hosts: (url: URL) => boolean) =>
			fieldLinks('html', text).map((link) => objectKeyFromStoredUrl(link, hosts));

		expect(policyKeys(html, copyHosts)).toEqual(files);
		expect([...collectStoredKeys(html, new Set(), copyHosts)]).toEqual(files);

		const { value, changes } = rewriteEmbeddedLegacyUrls(html, { baseUrl, legacyHosts });
		const text = String(value);
		expect(changes).toBe(files.length);
		expect(text).not.toContain('old-bucket');
		expect(policyKeys(text, newHost)).toEqual(files);
		expect([...collectStoredKeys(text, new Set(), newHost)]).toEqual(files);
	});
});
