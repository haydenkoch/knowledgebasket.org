import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startDevServer } from './helpers/dev-server';

vi.mock('$lib/server/media-access', () => ({
	mediaAudience: async () => 'public',
	PUBLIC_MEDIA_PREFIXES: [],
	PUBLIC_EDGE_SECONDS: 300
}));

describe('toolbox document delivery', () => {
	it('serves uploaded PDFs inline even when storage metadata is missing', async () => {
		const get = vi.fn(async () => ({
			body: new Response('%PDF-1.4\n').body,
			size: 9,
			uploaded: new Date(),
			httpEtag: '"pdf"'
		}));
		const mod = await import('../src/routes/uploads/[...path]/+server');
		const response = await mod.GET({
			params: { path: 'toolbox/original/example.pdf' },
			url: new URL('https://kb.example.com/uploads/toolbox/original/example.pdf'),
			request: new Request('https://kb.example.com/uploads/toolbox/original/example.pdf'),
			platform: { env: { UPLOADS: { get } } }
		} as never);
		expect(response.headers.get('content-type')).toBe('application/pdf');
		expect(response.headers.get('content-disposition')).toBe('inline');
	});
});

describe('toolbox document embedding headers', () => {
	let resourcesDir = '';
	let server: Awaited<ReturnType<typeof startDevServer>>;

	beforeAll(async () => {
		resourcesDir = await mkdtemp(join(tmpdir(), 'kb-toolbox-resources-'));
		await writeFile(join(resourcesDir, 'embedded.pdf'), Buffer.from('%PDF-1.4\n'));
		server = await startDevServer(4178, {
			KB_RESOURCES_PATH: resourcesDir
		});
	});

	afterAll(async () => {
		await server?.stop();
		if (resourcesDir) {
			await rm(resourcesDir, { recursive: true, force: true });
		}
	});

	it('allows same-origin iframe embedding for local PDF resources', async () => {
		const response = await fetch(`${server.baseUrl}/resources/embedded.pdf`);

		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('application/pdf');
		expect(response.headers.get('content-disposition')).toBe('inline');
		expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
	});

	it('keeps non-document routes locked out of framing', async () => {
		const response = await fetch(`${server.baseUrl}/manifest.webmanifest`);

		expect(response.status).toBe(200);
		expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
	});
});
