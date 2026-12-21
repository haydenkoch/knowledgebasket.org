import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/private', () => ({
	env: { ERROR_WEBHOOK_URL: 'https://alerts.example.test/hook' }
}));
vi.mock('$app/environment', () => ({ building: false, dev: true }));
vi.mock('@sentry/sveltekit', () => ({
	handleErrorWithSentry: (handler: unknown) => handler,
	sentryHandle: () => vi.fn(),
	setTag: vi.fn(),
	withScope: vi.fn(),
	logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));
vi.mock('$lib/server/auth', () => ({ auth: {}, googleAuthEnabled: false }));
vi.mock('$lib/server/access-control', () => ({ guardAdminRequest: vi.fn() }));
vi.mock('$lib/server/content-expiry', () => ({
	contentExpiryEnabled: () => false,
	startContentExpirySweep: vi.fn()
}));
vi.mock('better-auth/svelte-kit', () => ({ svelteKitHandler: vi.fn() }));

const code = 'INV-7Q2Z-made-up';

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('failed-request log', () => {
	it('keeps the invite code in a database error out of the log line and the alert', async () => {
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
		const fetch = vi.fn(async () => new Response(null));
		vi.stubGlobal('fetch', fetch);
		const { handleError } = await import('../src/hooks.server');

		const failure = new Error(
			`Failed query: select "email" from "organization_invites" where "token" = $1\nparams: ${code}`
		);
		failure.name = 'DrizzleQueryError';
		await handleError({
			error: failure,
			event: {
				route: { id: '/org-invites/[token]' },
				request: new Request(`https://example.com/org-invites/${code}?/accept`, { method: 'POST' })
			},
			status: 500,
			message: 'Internal Error'
		} as never);
		await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());

		const logLine = String(consoleError.mock.calls[0][0]);
		const [, alert] = fetch.mock.calls[0] as unknown as [string, RequestInit];
		const alertBody = String(alert.body);
		for (const written of [logLine, alertBody]) {
			expect(written).not.toContain(code);
			expect(JSON.parse(written)).toMatchObject({
				event: 'request.unhandled',
				path: '/org-invites/[token]',
				method: 'POST',
				status: 500,
				message: 'Internal Error',
				error: { name: 'DrizzleQueryError', message: 'Internal Error' }
			});
		}
	});
});
