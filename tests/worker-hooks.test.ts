import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handle } from '../src/hooks.server';

const getSession = vi.hoisted(() => vi.fn());
const withDatabase = vi.hoisted(() => vi.fn((run: () => Promise<Response>) => run()));
vi.mock('$app/environment', () => ({ building: false, dev: false }));
vi.mock('$lib/server/auth', () => ({ auth: { api: { getSession } }, googleAuthEnabled: false }));
vi.mock('$lib/server/db', () => ({ withDatabase }));
vi.mock('$lib/server/runtime-config', () => ({ assertProductionRuntimeConfig: vi.fn() }));

function invoke(path: string, limit?: () => Promise<{ success: boolean }>) {
	const url = new URL(path, 'https://kb.example.com');
	const media = path.startsWith('/uploads/');
	return handle({
		event: {
			url,
			route: { id: media ? '/uploads/[...path]' : path },
			request: new Request(url, { method: media ? 'GET' : 'POST' }),
			platform: { env: { AUTH_LIMIT: limit ? { limit } : undefined } },
			getClientAddress: () => '192.0.2.1'
		},
		resolve: async () => new Response('image')
	} as unknown as Parameters<typeof handle>[0]);
}

describe('Worker request boundaries', () => {
	beforeEach(() => vi.clearAllMocks());
	it.each(['/auth/login', '/api/auth/sign-in/email', '/auth/forgot-password'])(
		'limits %s before auth processing',
		async (path) => {
			const limit = vi.fn(async () => ({ success: false }));
			const response = await invoke(path, limit);
			expect(response.status).toBe(429);
			expect(response.headers.get('Retry-After')).toBe('60');
			expect(limit).toHaveBeenCalledWith({ key: '192.0.2.1' });
			expect(getSession).not.toHaveBeenCalled();
		}
	);
	it('fails closed when the deployed binding is missing', async () => {
		expect((await invoke('/auth/register')).status).toBe(503);
		expect(getSession).not.toHaveBeenCalled();
	});
	it('serves public uploads without opening a database or checking sessions', async () => {
		const response = await invoke('/uploads/jobs/cover.jpg');
		expect(await response.text()).toBe('image');
		expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
		expect(withDatabase).not.toHaveBeenCalled();
		expect(getSession).not.toHaveBeenCalled();
	});
});
