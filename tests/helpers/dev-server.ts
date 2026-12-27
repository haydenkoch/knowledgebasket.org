import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

type DevServer = { baseUrl: string; stop: () => Promise<void> };

/**
 * A running app to test over HTTP. Files that need no special settings share one server for the
 * whole run (see `shared-dev-server.ts`), so its rate limits count requests from all of them.
 * Pass `envOverrides`, even an empty object, to get a server of your own.
 */
export async function startDevServer(
	port: number,
	envOverrides?: Record<string, string>
): Promise<DevServer> {
	const shared = process.env.SHARED_DEV_SERVER;
	if (!shared || envOverrides) return launchDevServer(port, envOverrides);

	const response = await fetch(shared);
	const answer = await response.text();
	if (!response.ok) throw new Error(answer);
	return { baseUrl: answer, stop: async () => {} };
}

export async function launchDevServer(
	port: number,
	envOverrides: Record<string, string> = {}
): Promise<DevServer> {
	const assignedPort = await findAvailablePort(port);
	const baseUrl = `http://127.0.0.1:${assignedPort}`;
	const child = spawn(
		process.execPath,
		[
			'--import',
			'./tests/helpers/exit-with-parent.mjs',
			path.join(repoRoot, 'node_modules/vite/bin/vite.js'),
			'dev',
			'--host',
			'127.0.0.1',
			'--port',
			String(assignedPort),
			'--strictPort'
		],
		{
			cwd: repoRoot,
			env: {
				...process.env,
				TEST_DEV_SERVER: '1',
				ORIGIN: baseUrl,
				PUBLIC_ASSET_BASE_URL: `${baseUrl}/assets`,
				...envOverrides
			},
			stdio: ['ignore', 'pipe', 'pipe', 'ipc']
		}
	);

	let output = '';
	child.stdout?.on('data', (chunk) => {
		output += chunk.toString();
	});
	child.stderr?.on('data', (chunk) => {
		output += chunk.toString();
	});

	async function stop() {
		if (child.exitCode !== null || child.signalCode !== null) return;
		const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
		child.kill('SIGTERM');
		const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
		await exited;
		clearTimeout(timer);
	}

	try {
		if (!(await waitForServer(baseUrl, child, () => output))) {
			throw new Error(`Dev server failed to start on ${baseUrl}\n${output}`);
		}
		return { baseUrl, stop };
	} catch (error) {
		await stop();
		throw error;
	}
}

async function findAvailablePort(preferredPort: number): Promise<number> {
	for (let offset = 0; offset < 20; offset += 1) {
		const candidate = preferredPort + offset;
		if (await isPortAvailable(candidate)) return candidate;
	}

	return await new Promise<number>((resolve, reject) => {
		const server = net.createServer();
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const address = server.address();
			if (!address || typeof address === 'string') {
				server.close();
				reject(new Error('Unable to determine an available port'));
				return;
			}

			server.close(() => resolve(address.port));
		});
	});
}

function isPortAvailable(port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const server = net.createServer();
		server.once('error', () => resolve(false));
		server.listen(port, '127.0.0.1', () => {
			server.close(() => resolve(true));
		});
	});
}

async function waitForServer(
	baseUrl: string,
	child: ChildProcess,
	getOutput: () => string
): Promise<boolean> {
	const readinessUrl = `${baseUrl}/manifest.webmanifest`;

	for (let attempt = 0; attempt < 120; attempt += 1) {
		if (child.exitCode !== null) {
			return false;
		}

		try {
			const response = await fetch(readinessUrl, { redirect: 'manual' });
			if (response.status >= 200 && response.status < 500) {
				return true;
			}
		} catch {
			// Keep polling until the dev server is ready.
		}

		await delay(500);
	}

	throw new Error(`Timed out waiting for dev server\n${getOutput()}`);
}
