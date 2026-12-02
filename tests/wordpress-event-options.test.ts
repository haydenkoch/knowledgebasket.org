import { afterEach, describe, expect, it, vi } from 'vitest';
const config = vi.hoisted(() => ({
	CONTENT_PROVIDER: 'wordpress',
	CMS_INTERNAL_URL: 'http://127.0.0.1:8089'
}));
vi.mock('$env/dynamic/private', () => ({ env: config }));
import { getEventOptions } from '../src/lib/server/wordpress-event-options';
afterEach(() => {
	vi.unstubAllGlobals();
	config.CONTENT_PROVIDER = 'wordpress';
});

describe('WordPress event options transport', () => {
	it('reads editor-managed groups', async () => {
		const data = {
			typeGroups: [{ id: '13', label: 'New group', tags: ['New group', 'Custom type'] }]
		};
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json(data))
		);
		expect(await getEventOptions()).toEqual(data);
		expect(fetch).toHaveBeenCalledWith(
			new URL('http://127.0.0.1:8089/wp-json/kb/v1/event-options'),
			expect.objectContaining({ redirect: 'error' })
		);
	});
	it('rejects malformed choice responses', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json({ typeGroups: [{ id: '13', label: 'Bad', tags: [1] }] }))
		);
		await expect(getEventOptions()).rejects.toMatchObject({ status: 503 });
	});
	it('does not call WordPress in legacy mode', async () => {
		config.CONTENT_PROVIDER = 'legacy';
		vi.stubGlobal('fetch', vi.fn());
		expect(await getEventOptions()).toBeNull();
		expect(fetch).not.toHaveBeenCalled();
	});
});
