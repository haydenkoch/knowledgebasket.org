import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { launchDevServer } from './dev-server';

// Test files run in separate processes, so a server they share has to live here, in Vitest's
// main process. It starts when the first file asks for it: a run that needs none starts none.
export default async function setup() {
	let shared: ReturnType<typeof launchDevServer> | undefined;
	const control = createServer(async (_request, response) => {
		try {
			shared ??= launchDevServer(4173);
			response.end((await shared).baseUrl);
		} catch (error) {
			response.statusCode = 500;
			response.end(String(error));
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
