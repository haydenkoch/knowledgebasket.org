import { beforeEach, describe, expect, it, vi } from 'vitest';

const config = vi.hoisted(() => ({
	CONTENT_PROVIDER: 'wordpress',
	CMS_SITE_ID: 'knowledgebasket-local',
	AUTH_PROVIDER: 'wordpress',
	ORIGIN: 'https://knowledgebasket.local',
	CMS_ADMIN_URL: 'https://knowledgebasket-cms.local/wp-admin/',
	MEILISEARCH_HOST: 'https://legacy-search.example.test'
}));
const app = vi.hoisted(() => ({ dev: true }));
vi.mock('$env/dynamic/private', () => ({ env: config }));
vi.mock('$app/environment', () => app);
import { guardWordPressContentRehearsal } from '../src/lib/server/wordpress-rehearsal';
import {
	getSearchReadiness,
	isMeilisearchConfigured,
	isMeilisearchAvailable,
	searchIndex
} from '../src/lib/server/meilisearch';

function request(path: string, method = 'GET') {
	const url = new URL(path, 'https://knowledgebasket.local');
	return guardWordPressContentRehearsal({ url, request: new Request(url, { method }) });
}
beforeEach(() => {
	config.CONTENT_PROVIDER = 'wordpress';
	config.ORIGIN = 'https://knowledgebasket.local';
	config.CMS_ADMIN_URL = 'https://knowledgebasket-cms.local/wp-admin/';
	app.dev = true;
});

describe('local WordPress content rehearsal boundary', () => {
	it('allows only the paired private rack host and keeps legacy writes blocked', () => {
		const origin = 'https://preview--knowledgebasket--hayden.apps.rack01.lab.haydenkoch.com';
		const admin = 'https://cms--knowledgebasket--hayden.apps.rack01.lab.haydenkoch.com/wp-admin/';
		expect(request(origin)?.status).toBe(503);
		config.ORIGIN = origin;
		expect(request(origin)?.status).toBe(503);
		config.CMS_ADMIN_URL = admin;
		expect(request(origin)).toBeNull();
		expect(request(`${origin}/events/submit`)?.headers.get('location')).toBe(
			`${admin}post-new.php?post_type=kb_events`
		);
		expect(request(`${origin}/events/example`, 'POST')?.status).toBe(503);
		expect(request('https://knowledgebasket.org/')?.status).toBe(503);
		app.dev = false;
		expect(request(origin)?.status).toBe(503);
	});
	it('allows public browsing and native auth, but blocks legacy writes and account/feed jobs', () => {
		for (const path of [
			'/',
			'/events',
			'/events/public-slug',
			'/o/public-org',
			'/v/public-venue',
			'/search',
			'/api/search',
			'/auth/login'
		])
			expect(request(path)).toBeNull();
		expect(request('/auth/logout', 'POST')).toBeNull();
		for (const [path, method] of [
			['/events/public-slug', 'POST'],
			['/admin/events/123', 'POST'],
			['/api/source-ops/run-due', 'POST'],
			['/events/submit', 'POST'],
			['/api/reindex', 'GET'],
			['/calendar/private-token.ics', 'GET']
		])
			expect(request(path, method)?.status).toBe(503);
		expect(request('/admin/events')?.headers.get('location')).toBe(
			'https://knowledgebasket-cms.local/wp-admin/admin.php?page=knowledge-basket'
		);
		expect(request('/events/submit')?.headers.get('location')).toBe(
			'https://knowledgebasket-cms.local/wp-admin/post-new.php?post_type=kb_events'
		);
		expect(request('/account')?.headers.get('location')).toContain('page=kb-submissions');
		expect(request('/admin/users')?.headers.get('location')).toContain('/users.php');
	});
	it('refuses production and other hosts while leaving legacy mode unchanged', () => {
		app.dev = false;
		expect(request('/')?.status).toBe(503);
		app.dev = true;
		expect(request('https://knowledgebasket.org/')?.status).toBe(503);
		config.CONTENT_PROVIDER = 'postgres';
		expect(request('/admin/events/123', 'POST')).toBeNull();
	});
	it('does not read the legacy search index even when its host is configured', async () => {
		expect(isMeilisearchConfigured()).toBe(false);
		expect(await isMeilisearchAvailable()).toBe(false);
		expect((await getSearchReadiness()).state).toBe('offline');
		expect((await searchIndex('events', 'withdrawn')).hits).toEqual([]);
		config.CONTENT_PROVIDER = 'postgres';
		expect(isMeilisearchConfigured()).toBe(true);
	});
});
