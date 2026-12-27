import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { keepMissingFilesUncached } from '../scripts/lib/missing-file-cache.mjs';

const adapterWorker = 'node_modules/@sveltejs/adapter-cloudflare/files/worker.js';
const forever = 'public, immutable, max-age=31536000';

async function serve(status: number) {
	vi.stubGlobal('caches', {
		default: { match: async () => undefined, put: async () => undefined }
	});
	const source = keepMissingFilesUncached(await readFile(adapterWorker, 'utf8'));
	const runnable = source.replace(
		/^import .*$/gm,
		(line) =>
			({
				SERVER: 'class Server { async init() {} }',
				MANIFEST:
					'const manifest = { appPath: "_app", assets: new Set(), _: { server_assets: {} } }, prerendered = new Set(), base_path = "";',
				'cloudflare:workers': 'const env = {};'
			})[line.match(/from "(.+)"/)![1]]!
	);
	const worker = (
		await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(runnable)}`)
	).default;
	return (await worker.fetch(
		new Request('https://example.com/_app/immutable/chunks/a.js'),
		{
			ASSETS: {
				fetch: async () =>
					new Response(status === 200 ? 'ok' : null, {
						status,
						headers: { 'cache-control': forever }
					})
			}
		},
		{ waitUntil: () => undefined }
	)) as Response;
}

describe('files a deploy has not delivered yet', () => {
	it('are not remembered by the browser', async () => {
		const response = await serve(404);
		expect(response.status).toBe(404);
		expect(response.headers.get('cache-control')).toBe('no-store');
	});

	it('leaves files that exist cacheable', async () => {
		const response = await serve(200);
		expect(response.headers.get('cache-control')).toBe(forever);
		expect(await response.text()).toBe('ok');
	});

	it('stops the build when the adapter no longer matches', () => {
		expect(() => keepMissingFilesUncached('export default {}')).toThrow(/adapter changed/);
	});
});
