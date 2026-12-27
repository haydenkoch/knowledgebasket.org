import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getObjectStorageHealth } from '$lib/server/object-storage';
import { uploadImage } from '$lib/server/upload';
import { GET } from '../src/routes/uploads/[...path]/+server';

const bucket = vi.hoisted(() => ({ put: vi.fn(), head: vi.fn(), get: vi.fn() }));
vi.mock('$app/server', () => ({
	getRequestEvent: () => ({ platform: { env: { UPLOADS: bucket } } })
}));
// Who may read a file is covered in unpublished-media-access.test.ts.
vi.mock('$lib/server/media-access', () => ({
	mediaAudience: async () => 'public',
	PUBLIC_MEDIA_PREFIXES: [],
	PUBLIC_EDGE_SECONDS: 300
}));
vi.mock('$env/dynamic/public', () => ({
	env: { PUBLIC_ASSET_BASE_URL: 'https://kb.example.com/uploads' }
}));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]);
const WEBP = new Uint8Array([...Buffer.from('RIFF\0\0\0\0WEBPVP8 ')]);
async function read(path: string, headers: Record<string, string> = {}) {
	return GET({
		params: { path },
		url: new URL('https://kb.example.com/uploads/' + path),
		request: new Request('https://kb.example.com/uploads/' + path, { headers }),
		platform: { env: { UPLOADS: bucket } }
	} as unknown as Parameters<typeof GET>[0]);
}

describe('private R2 uploads', () => {
	beforeEach(() => vi.resetAllMocks());
	it('writes valid images to the binding and returns a site URL', async () => {
		const url = await uploadImage(new File([PNG], 'a.png', { type: 'image/png' }), 'jobs');
		expect(url).toMatch(/^https:\/\/kb\.example\.com\/uploads\/jobs\/.+\.png$/);
		expect(bucket.put).toHaveBeenCalledWith(url.split('/uploads/')[1], expect.any(Uint8Array), {
			httpMetadata: { contentType: 'image/png', cacheControl: expect.stringContaining('immutable') }
		});
		bucket.put.mockRejectedValueOnce(new Error('upload failed'));
		await expect(
			uploadImage(new File([PNG], 'a.png', { type: 'image/png' }), 'jobs')
		).rejects.toThrow('upload failed');
	});
	it('rejects active content before storage', async () => {
		await expect(
			uploadImage(new File(['a'], 'a.html', { type: 'text/html' }), 'jobs')
		).rejects.toThrow('JPG');
		expect(bucket.put).not.toHaveBeenCalled();
	});
	it('rejects files whose bytes do not match the declared image type', async () => {
		for (const [bytes, type] of [
			[Buffer.from('<svg onload=alert(1)>'), 'image/png'],
			[Buffer.from('%PDF-1.4'), 'image/jpeg'],
			[PNG, 'image/webp'],
			[JPEG, 'image/png']
		] as const) {
			await expect(uploadImage(new File([bytes], 'x', { type }), 'events')).rejects.toThrow(
				'does not open as a picture'
			);
		}
		expect(bucket.put).not.toHaveBeenCalled();
		for (const [bytes, type] of [
			[PNG, 'image/png'],
			[JPEG, 'image/jpeg'],
			[WEBP, 'image/webp']
		] as const) {
			await uploadImage(new File([bytes], 'x', { type }), 'events');
		}
		expect(bucket.put).toHaveBeenCalledTimes(3);
	});
	it('checks availability without writing or requiring a logo', async () => {
		bucket.head.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('offline'));
		expect(await getObjectStorageHealth()).toEqual({ configured: true, available: true });
		expect(await getObjectStorageHealth()).toEqual({ configured: true, available: false });
		expect(bucket.put).not.toHaveBeenCalled();
	});
	it('streams byte ranges and handles conditional reads', async () => {
		const object = {
			httpMetadata: { contentType: 'image/png' },
			size: 4,
			uploaded: new Date(),
			httpEtag: '"abc"'
		};
		bucket.get
			.mockResolvedValueOnce({
				...object,
				body: new Response('bc').body,
				range: { offset: 1, length: 2 }
			})
			.mockResolvedValueOnce(object);
		const response = await read('jobs/a.png', { range: 'bytes=1-2' });
		expect(response.status).toBe(206);
		expect(response.headers.get('content-range')).toBe('bytes 1-2/4');
		expect(await response.text()).toBe('bc');
		expect((await read('jobs/a.png', { 'if-none-match': '"abc"' })).status).toBe(304);
	});
	it('serves a full response even if R2 reports a range for the whole object', async () => {
		bucket.get.mockResolvedValueOnce({
			uploaded: new Date(),
			httpEtag: '"abc"',
			body: new Response('abc').body,
			size: 3,
			range: { offset: 0, length: 3 }
		});
		const response = await read('jobs/file');
		expect(response.status).toBe(200);
		expect(response.headers.has('content-range')).toBe(false);
		expect(response.headers.get('content-disposition')).toBe('attachment');
		expect(await response.text()).toBe('abc');
	});
	it('rejects malformed keys and missing objects', async () => {
		await expect(read('../admin')).rejects.toMatchObject({ status: 400 });
		expect(bucket.get).not.toHaveBeenCalled();
		bucket.get.mockResolvedValueOnce(null);
		await expect(read('missing')).rejects.toMatchObject({ status: 404 });
	});
});
