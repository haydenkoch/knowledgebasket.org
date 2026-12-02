import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import contract from '../infra/wordpress/content-contract.json';
const config = vi.hoisted(() => ({
	CONTENT_PROVIDER: 'wordpress',
	CMS_INTERNAL_URL: 'http://127.0.0.1:8089'
}));
vi.mock('$env/dynamic/private', () => ({ env: config }));
vi.mock('$env/dynamic/public', () => ({
	env: { PUBLIC_ASSET_BASE_URL: 'https://knowledgebasket.local/media' }
}));
vi.mock('$lib/server/db', () => ({
	db: new Proxy(
		{},
		{
			get() {
				throw new Error('Legacy database must not handle this WordPress read');
			}
		}
	)
}));
vi.mock('$lib/server/meilisearch', () => ({
	indexEvent: vi.fn(),
	indexDocument: vi.fn(),
	removeDocument: vi.fn()
}));
vi.mock('$lib/server/source-provenance', () => ({ getSourceProvenanceByPublishedRecord: vi.fn() }));

import { wordpressPage, wordpressHomepageRows } from '../src/lib/server/wordpress-content';
import {
	getEvents,
	getEventBySlug,
	getRelatedEvents,
	getRedirectToSlug,
	getUpcomingEventsByOrganizationId
} from '../src/lib/server/events';
import { getPublishedFunding, getFundingBySlug } from '../src/lib/server/funding';
import { getPublishedJobs, getJobBySlug } from '../src/lib/server/jobs';
import { getPublishedResources, getResourceBySlug } from '../src/lib/server/toolbox';
import { getPublishedBusinesses, getBusinessBySlug } from '../src/lib/server/red-pages';
import { getOrganizations, getOrganizationBySlug } from '../src/lib/server/organizations';
import { getVenues, getVenueBySlug } from '../src/lib/server/venues';

function record(kind: keyof typeof contract.entities) {
	const entity = contract.entities[kind];
	const row: Record<string, unknown> = Object.fromEntries(
		Object.entries(entity.fields).map(([name, field]) => [
			name,
			'default' in field ? field.default : null
		])
	);
	return {
		...row,
		id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
		slug: `local-${kind}`,
		[entity.titleField]: `Local ${kind}`,
		status: 'published',
		visibility: 'public',
		createdAt: '2026-09-01T00:00:00Z',
		updatedAt: '2026-09-02T00:00:00Z',
		startDate: '2026-09-01T00:00:00Z',
		endDate: '2099-09-01T00:00:00Z',
		resourceType: 'guide'
	};
}

beforeEach(() => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: URL) => {
			const kind = url.pathname.split('/').at(-1) as keyof typeof contract.entities;
			return Response.json({ items: [record(kind)], page: 1, total: 1, pages: 1 });
		})
	);
});
afterEach(() => vi.unstubAllGlobals());

describe('WordPress public read compatibility', () => {
	it('retains collection and detail contracts for all five public content groups without Postgres', async () => {
		const groups = [
			[getEvents, getEventBySlug, 'events'],
			[getPublishedFunding, getFundingBySlug, 'funding'],
			[getPublishedJobs, getJobBySlug, 'jobs'],
			[getPublishedResources, getResourceBySlug, 'toolbox'],
			[getPublishedBusinesses, getBusinessBySlug, 'redpages']
		] as const;
		for (const [list, detail, kind] of groups) {
			const rows = await list();
			expect(rows).toHaveLength(1);
			expect(rows[0].coil).toBe(kind);
			expect((await detail(`local-${kind}`))?.id).toBe(rows[0].id);
		}
	});
	it('preserves organization and venue row dates and lookup contracts', async () => {
		expect((await getOrganizations()).orgs[0].updatedAt).toBeInstanceOf(Date);
		expect((await getVenues()).venues[0].updatedAt).toBeInstanceOf(Date);
		expect((await getOrganizationBySlug('local-organizations'))?.name).toBe('Local organizations');
		expect((await getVenueBySlug('local-venues'))?.name).toBe('Local venues');
	});
	it('keeps ongoing events and preserves public relation filter requests', async () => {
		expect(
			await getUpcomingEventsByOrganizationId('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
		).toHaveLength(1);
		expect(vi.mocked(fetch).mock.calls[0][0].toString()).toContain('organization_id=');
	});
	it('reads related events only from WordPress and does not revive legacy redirects', async () => {
		const rows = await getRelatedEvents('current-event', 'public-org', 'public-venue');
		expect(rows).toHaveLength(1);
		expect(rows[0].adminNotes).toBeUndefined();
		expect(await getRelatedEvents(rows[0].id, 'public-org', 'public-venue')).toEqual([]);
		expect(await getRedirectToSlug('old-slug')).toBeNull();
	});
	it('fails closed when the CMS returns private or unpublished content', async () => {
		for (const override of [{ status: 'draft' }, { visibility: 'private' }, { unlisted: true }]) {
			vi.mocked(fetch).mockResolvedValueOnce(
				Response.json({ items: [{ ...record('events'), ...override }], total: 1, pages: 1 })
			);
			await expect(wordpressPage('events')).rejects.toMatchObject({ status: 503 });
		}
	});
	it('does not silently fall back to legacy content on a CMS failure', async () => {
		vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 500 }));
		await expect(getEvents()).rejects.toMatchObject({ status: 503 });
	});
	it('applies homepage exclusions, active windows, order and limits', () => {
		const rows = [
			{ id: 'ended', title: 'Ended', endDate: new Date('2000-01-01') },
			{
				id: 'ongoing',
				title: 'Ongoing',
				startDate: new Date('2000-01-01'),
				endDate: new Date('2099-01-01')
			},
			{ id: 'excluded', title: 'Excluded', endDate: new Date('2099-01-01') }
		];
		expect(
			wordpressHomepageRows(rows, {
				limit: 1,
				sortBy: 'title',
				sortDir: 'asc',
				futureOnly: true,
				excludedIds: ['excluded']
			}).map((row) => row.id)
		).toEqual(['ongoing']);
	});
});
