import { afterEach, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/private', () => ({
	env: { ERROR_WEBHOOK_URL: 'https://hooks.example.test/errors' }
}));

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

// Every unhandled error waits for this webhook before the error page is sent.
// A webhook that accepts the connection and never answers used to hold it open.
it('a webhook that never answers does not hold the error response', async () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	// Stand in for the clock: the timeout signal fires 20 ms after it is made.
	vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
		const controller = new AbortController();
		setTimeout(() => controller.abort(new DOMException('timed out', 'TimeoutError')), 20);
		return controller.signal;
	});
	vi.stubGlobal(
		'fetch',
		(_url: string, init?: RequestInit) =>
			new Promise((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
			})
	);
	const { captureServerError } = await import('../src/lib/server/observability');

	let finished = false;
	const pending = captureServerError('request.unhandled', new Error('boom')).then(() => {
		finished = true;
	});
	await new Promise((resolve) => setTimeout(resolve, 200));
	expect(finished).toBe(true);
	await pending;
});
