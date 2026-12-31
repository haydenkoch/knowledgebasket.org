import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { launchDevServer } from './dev-server';

// Test files run in separate processes, so a server they share has to live here, in Vitest's
// main process. It starts when the first file asks for it: a run that needs none starts none.
export default async function setup() {
	let shared: ReturnType<typeof launchDevServer> | undefined;
	const control = createServer(async (_request, response) => {
		if (!shared) {
			shared = launchDevServer(4173);
			// Printed once, here. The test files are told where to look.
			shared.catch((error) => console.error('The shared dev server did not start:', error));
		}
		try {
			response.end((await shared).baseUrl);
		} catch {
			response.statusCode = 500;
			response.end('The shared dev server did not start. See the test run output for the cause.');
		}
	});
	await new Promise<void>((resolve) => control.listen(0, '127.0.0.1', resolve));
	process.env.SHARED_DEV_SERVER = `http://127.0.0.1:${(control.address() as AddressInfo).port}`;

	return async () => {
		control.close();
		control.closeAllConnections();
		await (await shared?.catch(() => undefined))?.stop();
	};
}
