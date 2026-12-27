import { beforeEach, describe, expect, it, vi } from 'vitest';

const getResourceBySlug = vi.fn();
const mediaAudience = vi.hoisted(() => vi.fn());

vi.mock('../src/lib/server/toolbox', () => ({
	getResourceBySlug
}));
vi.mock('../src/lib/server/media-access', () => ({ mediaAudience, PUBLIC_EDGE_SECONDS: 300 }));

const request = new Request('https://kb.example.com/toolbox/x/preview');
const url = new URL(request.url);

describe('toolbox preview security', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mediaAudience.mockResolvedValue('public');
	});

	it('rejects local PDF URLs without proxying them', async () => {
		getResourceBySlug.mockResolvedValueOnce({
			id: 'resource-1',
			slug: 'unsafe-resource',
			externalUrl: 'http://127.0.0.1/private.pdf',
			fileUrl: null
		});

		const mod = await import('../src/routes/toolbox/[slug]/preview/+server');
		const fetchMock = vi.fn();

		await expect(
			mod.GET({
				params: { slug: 'unsafe-resource' },
				fetch: fetchMock,
				locals: { user: null }
			} as never)
		).rejects.toMatchObject({ status: 404 });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('allows self-hosted upload PDFs through the preview proxy', async () => {
		getResourceBySlug.mockResolvedValueOnce({
			id: 'resource-2',
			slug: 'safe-resource',
			externalUrl: null,
			fileUrl: '/uploads/toolbox/original/example.pdf'
		});

		const mod = await import('../src/routes/toolbox/[slug]/preview/+server');
		const fetchMock = vi.fn();
		const get = vi.fn().mockResolvedValue({
			body: new Response('%PDF-1.4\n').body,
			httpMetadata: { contentType: 'application/pdf' }
		});

		const response = await mod.GET({
			params: { slug: 'safe-resource' },
			fetch: fetchMock,
			platform: { env: { UPLOADS: { get } } },
			request,
			url,
			locals: { user: null }
		} as never);

		expect(get).toHaveBeenCalledWith('toolbox/original/example.pdf');
		expect(fetchMock).not.toHaveBeenCalled();
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('application/pdf');
		expect(response.headers.get('content-disposition')).toBe('inline');
	});

	it('keeps moderator previews of unpublished PDFs out of shared caches', async () => {
		getResourceBySlug.mockResolvedValueOnce({
			id: 'resource-3',
			slug: 'pending-resource',
			status: 'pending',
			externalUrl: null,
			fileUrl: '/uploads/toolbox/original/pending.pdf'
		});

		const mod = await import('../src/routes/toolbox/[slug]/preview/+server');
		const get = vi.fn().mockResolvedValue({
			body: new Response('%PDF-1.4\n').body,
			httpMetadata: { contentType: 'application/pdf' }
		});

		const response = await mod.GET({
			params: { slug: 'pending-resource' },
			platform: { env: { UPLOADS: { get } } },
			request,
			url,
			locals: { user: { id: 'mod-1', role: 'moderator' } }
		} as never);

		expect(response.headers.get('cache-control')).toBe('private, no-store');
	});
});

describe('toolbox preview reads stored files from R2', () => {
	const bucket = { get: vi.fn() };
	const pdfObject = (contentType = 'application/pdf') => ({
		body: new Response('%PDF-1.4\n').body,
		httpMetadata: { contentType }
	});
	const call = (fileUrl: string, fetchMock = vi.fn(), status = 'published') => {
		getResourceBySlug.mockResolvedValueOnce({
			id: 'resource-r2',
			slug: 'r2-resource',
			status,
			externalUrl: null,
			fileUrl
		});
		return import('../src/routes/toolbox/[slug]/preview/+server').then((mod) =>
			mod.GET({
				params: { slug: 'r2-resource' },
				fetch: fetchMock,
				platform: { env: { UPLOADS: bucket } },
				request,
				url,
				locals: { user: null }
			} as never)
		);
	};

	beforeEach(() => {
		vi.clearAllMocks();
		bucket.get.mockImplementation(async () => pdfObject());
		mediaAudience.mockResolvedValue('public');
	});

	it.each([
		'/uploads/../admin/export.pdf',
		'/uploads/toolbox/%2e%2e/secret.pdf',
		'/uploads/a\\..\\b.pdf',
		'/uploads/api/admin?x.pdf',
		'/uploads/api/admin#x.pdf'
	])('rejects stored path %s without fetching same-origin routes', async (fileUrl) => {
		const fetchMock = vi.fn();
		await expect(call(fileUrl, fetchMock)).rejects.toMatchObject({ status: 404 });
		expect(fetchMock).not.toHaveBeenCalled();
		expect(bucket.get).not.toHaveBeenCalled();
	});

	it('serves uploads straight from the bucket without event.fetch', async () => {
		const fetchMock = vi.fn();
		const response = await call('/uploads/toolbox/original/example.pdf', fetchMock);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(bucket.get).toHaveBeenCalledWith('toolbox/original/example.pdf');
		expect(response.headers.get('content-type')).toBe('application/pdf');
		// Review 5 round 2: the same five-minute window as /uploads, so a takedown holds as soon.
		expect(response.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300');
	});

	// Review 5: a visible listing could serve a stored PDF that /uploads refuses.
	it('refuses a stored file the media policy refuses, without reading it', async () => {
		mediaAudience.mockResolvedValue(null);
		await expect(call('/uploads/events/private.pdf')).rejects.toMatchObject({ status: 404 });
		expect(mediaAudience).toHaveBeenCalledWith('events/private.pdf', request.headers, url.origin);
		expect(bucket.get).not.toHaveBeenCalled();
	});

	it('keeps a staff-only file out of shared caches even on a published listing', async () => {
		mediaAudience.mockResolvedValue('staff');
		const response = await call('/uploads/toolbox/original/pending.pdf');
		expect(response.headers.get('cache-control')).toBe('private, no-store');
	});

	it('maps legacy /resources paths to the resources prefix', async () => {
		await call('/resources/guides/a.pdf');
		expect(bucket.get).toHaveBeenCalledWith('resources/guides/a.pdf');
	});

	it('refuses objects that are not PDFs', async () => {
		bucket.get.mockResolvedValueOnce({
			body: new Response('<script>alert(1)</script>').body,
			httpMetadata: { contentType: 'text/html' }
		});
		await expect(call('/uploads/toolbox/original/evil.pdf')).rejects.toMatchObject({
			status: 404
		});
	});

	it('does not reflect upstream types or publicly cache external PDFs', async () => {
		getResourceBySlug.mockResolvedValueOnce({
			id: 'resource-ext',
			slug: 'ext',
			status: 'published',
			externalUrl: 'https://93.184.215.14/doc.pdf',
			fileUrl: null
		});
		const eventFetch = vi.fn();
		const globalFetch = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(
				new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
			)
			.mockResolvedValueOnce(
				new Response('%PDF-1.7\n', { headers: { 'content-type': 'application/octet-stream' } })
			);
		const mod = await import('../src/routes/toolbox/[slug]/preview/+server');
		const event = {
			params: { slug: 'ext' },
			fetch: eventFetch,
			platform: { env: { UPLOADS: bucket } },
			locals: { user: null }
		} as never;
		await expect(mod.GET(event)).rejects.toMatchObject({ status: 502 });
		getResourceBySlug.mockResolvedValueOnce({
			id: 'resource-ext',
			slug: 'ext',
			status: 'published',
			externalUrl: 'https://93.184.215.14/doc.pdf',
			fileUrl: null
		});
		const response = await mod.GET(event);
		expect(eventFetch).not.toHaveBeenCalled();
		expect(response.headers.get('content-type')).toBe('application/pdf');
		expect(response.headers.get('cache-control')).toBe('private, no-store');
		globalFetch.mockRestore();
	});

	it('refuses remote PDFs larger than the preview cap', async () => {
		getResourceBySlug.mockResolvedValueOnce({
			id: 'resource-big',
			slug: 'big',
			status: 'published',
			externalUrl: 'https://93.184.215.14/big.pdf',
			fileUrl: null
		});
		const globalFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
			new Response('%PDF-1.7\n', {
				headers: { 'content-length': String(100 * 1024 * 1024) }
			})
		);
		const mod = await import('../src/routes/toolbox/[slug]/preview/+server');
		await expect(
			mod.GET({
				params: { slug: 'big' },
				platform: { env: { UPLOADS: bucket } },
				locals: { user: null }
			} as never)
		).rejects.toMatchObject({ status: 502 });
		globalFetch.mockRestore();
	});

	it('refuses stored PDFs larger than the preview cap without buffering them', async () => {
		const chunk = new Uint8Array(1024 * 1024);
		let sent = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				sent += 1;
				controller.enqueue(sent === 1 ? new TextEncoder().encode('%PDF-1.7\n') : chunk);
				if (sent > 40) controller.close();
			}
		});
		bucket.get.mockResolvedValueOnce({ body, httpMetadata: { contentType: 'application/pdf' } });
		await expect(call('/uploads/toolbox/original/huge.pdf')).rejects.toMatchObject({
			status: 404
		});
		expect(sent).toBeLessThan(40);
	});

	it('gives the remote PDF fetch a timeout', async () => {
		getResourceBySlug.mockResolvedValueOnce({
			id: 'resource-slow',
			slug: 'slow',
			status: 'published',
			externalUrl: 'https://93.184.215.14/slow.pdf',
			fileUrl: null
		});
		const globalFetch = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValueOnce(new Response('%PDF-1.7\n'));
		const mod = await import('../src/routes/toolbox/[slug]/preview/+server');
		await mod.GET({
			params: { slug: 'slow' },
			platform: { env: { UPLOADS: bucket } },
			locals: { user: null }
		} as never);
		expect(globalFetch.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
		globalFetch.mockRestore();
	});
});
