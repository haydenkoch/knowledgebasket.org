import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { expect, it } from 'vitest';

it('ends a test process when its parent goes away, even with process.exit replaced', async () => {
	const child = spawn(
		process.execPath,
		[
			'--import',
			'./tests/helpers/exit-with-parent.mjs',
			'--eval',
			'process.exit = () => {}; setInterval(() => {}, 1000); process.send("ready");'
		],
		{ stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }
	);
	try {
		await once(child, 'message');
		child.disconnect();
		expect(await once(child, 'exit', { signal: AbortSignal.timeout(5000) })).toEqual([0, null]);
	} finally {
		child.kill('SIGKILL');
	}
});
