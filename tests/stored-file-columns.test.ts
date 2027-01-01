import { describe, expect, it } from 'vitest';
import { rewriteLegacyLocalObjectStorageUrl } from '$lib/config/public-assets-core';
import { REFERENCED_URL_QUERIES } from '../scripts/lib/bucket-copy-plan.mjs';
import {
	JSON_SETTING_KEYS,
	REWRITE_TABLES,
	rewriteEmbeddedLegacyUrls,
	URL_SETTING_KEYS
} from '../scripts/lib/legacy-asset-rewrite';
import {
	policyHostMatcher,
	PUBLISHING_SOURCES,
	publishedKeys
} from '../scripts/lib/media-policy.mjs';

// Review 5, P2 (reconciliation item 12): the read rule publishes files linked from a job's
// Application Instructions and Benefits, but the forward copy and the link rewrite skipped those
// columns, so such a file could be left behind and its link left on the old host.
const REWRITE_KIND = { url: 'text', urls: 'jsonb', html: 'rich' } as const;

function copiedColumns(table: string) {
	const query = REFERENCED_URL_QUERIES[table as keyof typeof REFERENCED_URL_QUERIES];
	const columns = query && /^select (.+?) from /.exec(query)?.[1];
	return columns ? columns.split(',').map((column) => column.trim()) : [];
}

describe('every field the read rule publishes from is copied and rewritten', () => {
	const fields = PUBLISHING_SOURCES.filter((source) => source.table !== 'site_settings').flatMap(
		(source) => Object.entries(source.fields).map(([column, kind]) => [source.table, column, kind])
	);

	it.each(fields)('%s.%s', (table, column, kind) => {
		expect(copiedColumns(table), 'forward copy inventory').toContain(column);
		const rewrite = REWRITE_TABLES.find((config) => config.table === table);
		expect(rewrite?.fields, 'link rewrite').toContainEqual({
			column,
			kind: REWRITE_KIND[kind as keyof typeof REWRITE_KIND]
		});
	});

	it('and every setting it publishes from', () => {
		const settings = PUBLISHING_SOURCES.filter((source) => source.table === 'site_settings');
		const keys = settings.flatMap((source) =>
			[...source.where.matchAll(/'([^']+)'/g)].map((match) => match[1])
		);
		expect(keys.length).toBeGreaterThan(0);
		for (const key of keys) {
			expect(REFERENCED_URL_QUERIES.site_settings).toContain(`'${key}'`);
			expect([...JSON_SETTING_KEYS, ...URL_SETTING_KEYS]).toContain(key);
		}
	});
});

// Review 5, P2: a legacy link with lowercase percent escapes was copied and rewritten keeping its
// spelling, but the read rule only accepts the key raw or exactly as encodeURIComponent writes it,
// so the rewritten link stayed private.
describe('a rewritten link is one the read rule accepts', () => {
	const baseUrl = 'https://kb.example.com/uploads';
	const legacyHosts = ['old-bucket.example.com'];
	const hosts = policyHostMatcher({ siteOrigin: 'https://kb.example.com' });
	const source = (name: string) => PUBLISHING_SOURCES.find((entry) => entry.name === name)!;

	it.each([
		['https://old-bucket.example.com/uploads/jobs/caf%c3%a9%20x.png?v=1', 'jobs/café x.png'],
		['http://localhost:9000/kb-uploads/jobs/caf%C3%a9.png', 'jobs/café.png'],
		['http://localhost:9000/uploads/jobs/caf%C3%A9.png', 'jobs/café.png'],
		['http://localhost:9000/uploads/jobs/a%2db.png', 'jobs/a-b.png'],
		['http://localhost:9000/uploads/jobs/plain.png', 'jobs/plain.png']
	])('%s', (link, key) => {
		const rewritten = rewriteLegacyLocalObjectStorageUrl(link, { baseUrl, legacyHosts });
		expect(rewritten).not.toBeNull();
		expect([...publishedKeys(source('jobs'), { image_url: rewritten }, hosts)]).toEqual([key]);

		const html = `<p><a href="${link}">Apply here</a></p>`;
		const { value } = rewriteEmbeddedLegacyUrls(html, { baseUrl, legacyHosts });
		expect([...publishedKeys(source('jobs'), { benefits: value }, hosts)]).toEqual([key]);
	});

	it('keeps a link already written in an accepted spelling as it is', () => {
		const link = 'https://old-bucket.example.com/uploads/jobs/c%20d.png?v=2#top';
		expect(rewriteLegacyLocalObjectStorageUrl(link, { baseUrl, legacyHosts })).toBe(
			`${baseUrl}/jobs/c%20d.png?v=2#top`
		);
	});
});
