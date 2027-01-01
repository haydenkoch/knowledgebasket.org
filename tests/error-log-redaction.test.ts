import { afterEach, describe, expect, it, vi } from 'vitest';
import { DrizzleQueryError } from 'drizzle-orm/errors';

const webhookEnv: Record<string, string | undefined> = {
	ERROR_WEBHOOK_URL: 'https://hooks.example.test/errors'
};
vi.mock('$env/dynamic/private', () => ({ env: webhookEnv }));

const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

function captureOutputs() {
	const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
	const fetchMock = vi.fn(
		async (_url: string, _init?: RequestInit) => new Response(null, { status: 204 })
	);
	vi.stubGlobal('fetch', fetchMock);
	return () =>
		[
			...consoleError.mock.calls.map((call) => String(call[0])),
			...fetchMock.mock.calls.map(([, init]) => String(init?.body))
		].join('\n');
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('captureServerError redaction', () => {
	it('removes drizzle query parameters from the message and stack', async () => {
		const output = captureOutputs();
		const { captureServerError } = await import('../src/lib/server/observability');
		const error = new DrizzleQueryError(
			'select * from organization_invites where token = $1',
			[TOKEN],
			new Error('connection refused')
		);

		await captureServerError('request.unhandled', error);

		const text = output();
		expect(text).toContain('organization_invites');
		expect(text).toContain('params: [REDACTED]');
		expect(text).not.toContain(TOKEN);
	});

	it('removes tokens from URL paths and query strings', async () => {
		const output = captureOutputs();
		const { captureServerError } = await import('../src/lib/server/observability');

		await captureServerError(
			'request.unhandled',
			new Error(
				`fetch failed for https://kb.example/org-invites/${TOKEN} and /account/calendar/feed/${TOKEN} and https://kb.example/x?key=${TOKEN} and /auth/reset-password?token=${TOKEN} and /api/auth/reset-password/${TOKEN}`
			)
		);

		const text = output();
		expect(text).toContain('/org-invites/[REDACTED]');
		expect(text).not.toContain(TOKEN);
	});
});

describe('handleError', () => {
	it('logs the route id instead of the token-bearing pathname', async () => {
		vi.doMock('$lib/server/db', () => ({ withDatabase: vi.fn() }));
		vi.doMock('$lib/server/auth', () => ({ auth: {}, googleAuthEnabled: false }));
		const output = captureOutputs();
		const { handleError } = await import('../src/hooks.server');

		await handleError({
			error: new Error('boom'),
			status: 500,
			message: 'Internal Error',
			event: {
				url: new URL(`https://kb.example/org-invites/${TOKEN}`),
				route: { id: '/org-invites/[token]' },
				request: new Request(`https://kb.example/org-invites/${TOKEN}`)
			}
		} as never);

		const text = output();
		expect(text).toContain('/org-invites/[token]');
		expect(text).not.toContain(TOKEN);
	});
});
