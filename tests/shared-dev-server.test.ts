import { expect, it, vi } from 'vitest';
import setup from './helpers/shared-dev-server';

vi.mock('./helpers/dev-server', () => ({
	launchDevServer: vi.fn(async () => {
		throw new Error('port already taken');
	})
}));

it('a server that does not start is explained once in the run output', async () => {
	const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
	const before = process.env.SHARED_DEV_SERVER;
	const stop = await setup();
	try {
		for (let file = 0; file < 2; file += 1) {
			const response = await fetch(process.env.SHARED_DEV_SERVER!);
			expect(response.status).toBe(500);
			expect(await response.text()).toBe(
				'The shared dev server did not start. See the test run output for the cause.'
			);
		}
		expect(logged.mock.calls).toEqual([
			[expect.any(String), expect.objectContaining({ message: 'port already taken' })]
		]);
	} finally {
		await stop();
		if (before === undefined) delete process.env.SHARED_DEV_SERVER;
		else process.env.SHARED_DEV_SERVER = before;
		logged.mockRestore();
	}
});
