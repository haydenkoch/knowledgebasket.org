import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startDevServer } from './helpers/dev-server';

let server: Awaited<ReturnType<typeof startDevServer>>;

describe('search API contract', () => {
	beforeAll(async () => {
		server = await startDevServer(4174);
	});

	afterAll(async () => {
		await server?.stop();
	});

	it('serves full search results directly from PostgreSQL', async () => {
		const response = await fetch(`${server.baseUrl}/api/search?q=tribal`);
		expect(response.status).toBe(200);

		const payload = (await response.json()) as {
			query: string;
			resultSource: string;
			readiness: { state: string; detail: string };
			experience: { degraded: boolean; degradedLabel?: string };
			request: { surface: string; scope: string };
			fallbackReason?: string;
			groups: Array<{ key: string; results: unknown[] }>;
		};

		expect(payload.query).toBe('tribal');
		expect(payload.readiness.state).toBe('ready');
		expect(payload.readiness.detail).toBe('ready');
		expect(payload.resultSource).toBe('database');
		expect(payload.experience.degraded).toBe(false);
		expect(payload.experience.degradedLabel).toBeUndefined();
		expect(payload.request.surface).toBe('autocomplete');
		expect(payload.request.scope).toBe('all');
		expect(payload.fallbackReason).toBeUndefined();
		expect(Array.isArray(payload.groups)).toBe(true);
	});
	it('ignores admin-only scopes and the admin surface for signed-out callers', async () => {
		const response = await fetch(`${server.baseUrl}/api/search?q=feed&surface=admin&scope=sources`);
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control') ?? '').not.toContain('private');

		const payload = (await response.json()) as {
			request: { surface: string; scope: string };
			groups: Array<{ key: string }>;
		};
		expect(payload.request.surface).toBe('autocomplete');
		expect(payload.request.scope).toBe('all');
		expect(payload.groups.map((group) => group.key)).not.toContain('sources');
	});
});
