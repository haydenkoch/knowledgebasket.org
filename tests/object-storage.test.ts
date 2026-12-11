import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// A local S3-compatible stand-in for MinIO: the AWS SDK sends real signed requests to it.
type StoredObject = { body: Buffer; contentType: string | undefined };

const storageEnv = vi.hoisted(() => ({}) as Record<string, string | undefined>);

vi.mock('$env/dynamic/private', () => ({ env: storageEnv }));
vi.mock('$env/dynamic/public', () => ({
	env: { PUBLIC_ASSET_BASE_URL: 'https://assets.example.com/kb-uploads' }
}));

const BUCKET = 'kb-uploads';
const buckets = new Set<string>();
const policies = new Map<string, string>();
const objects = new Map<string, StoredObject>();
const requests: string[] = [];
let server: http.Server;

function decodeAwsChunked(body: Buffer): Buffer {
	const parts: Buffer[] = [];
	let offset = 0;
	while (offset < body.length) {
		const lineEnd = body.indexOf('\r\n', offset);
		const size = Number.parseInt(body.subarray(offset, lineEnd).toString().split(';')[0], 16);
		if (!size) break;
		parts.push(body.subarray(lineEnd + 2, lineEnd + 2 + size));
		offset = lineEnd + 2 + size + 2;
	}
	return Buffer.concat(parts);
}

function sendXmlError(res: http.ServerResponse, status: number, code: string) {
	res.writeHead(status, { 'content-type': 'application/xml' });
	res.end(
		`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message><RequestId>test</RequestId></Error>`
	);
}

function startS3Stub(): Promise<number> {
	server = http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on('data', (chunk) => chunks.push(chunk));
		req.on('end', () => {
			const url = new URL(req.url ?? '/', 'http://localhost');
			const [, bucket, ...keyParts] = url.pathname.split('/');
			const key = decodeURIComponent(keyParts.join('/'));
			const method = req.method ?? 'GET';
			requests.push(`${method} /${bucket}${key ? `/${key}` : ''}${url.search}`);

			if (!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256')) {
				return sendXmlError(res, 403, 'AccessDenied');
			}

			let body: Buffer = Buffer.concat(chunks);
			if (String(req.headers['content-encoding'] ?? '').includes('aws-chunked')) {
				body = decodeAwsChunked(body);
			}

			if (!key) {
				if (method === 'HEAD') {
					res.writeHead(buckets.has(bucket) ? 200 : 404);
					return res.end();
				}
				if (method === 'PUT' && url.searchParams.has('policy')) {
					policies.set(bucket, body.toString('utf8'));
					res.writeHead(204);
					return res.end();
				}
				if (method === 'PUT') {
					buckets.add(bucket);
					res.writeHead(200);
					return res.end();
				}
			}

			if (!buckets.has(bucket)) return sendXmlError(res, 404, 'NoSuchBucket');

			if (method === 'PUT') {
				objects.set(key, { body, contentType: req.headers['content-type'] });
				res.writeHead(200, { etag: '"test-etag"' });
				return res.end();
			}
			if (method === 'GET') {
				const object = objects.get(key);
				if (!object) return sendXmlError(res, 404, 'NoSuchKey');
				res.writeHead(200, {
					'content-type': object.contentType ?? 'application/octet-stream',
					'content-length': String(object.body.length),
					etag: '"test-etag"',
					'last-modified': new Date('2026-01-01T00:00:00Z').toUTCString()
				});
				return res.end(object.body);
			}

			sendXmlError(res, 405, 'MethodNotAllowed');
		});
	});

	return new Promise((resolve) => {
		server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
	});
}

describe('object storage (S3 / MinIO client)', () => {
	beforeAll(async () => {
		const port = await startS3Stub();
		Object.assign(storageEnv, {
			MINIO_ENDPOINT: `http://127.0.0.1:${port}`,
			MINIO_ACCESS_KEY: 'test-access-key',
			MINIO_SECRET_KEY: 'test-secret-key',
			MINIO_BUCKET: BUCKET
		});
	});

	afterAll(async () => {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	});

	it('creates the bucket, uploads an object and reads it back', async () => {
		const { putUploadObject, getUploadObject } = await import('../src/lib/server/object-storage');
		const payload = new TextEncoder().encode('hello from the uploads test');

		const publicUrl = await putUploadObject('uploads/test/hello.txt', payload, 'text/plain');

		expect(publicUrl).toBe('https://assets.example.com/kb-uploads/uploads/test/hello.txt');
		expect(buckets.has(BUCKET)).toBe(true);
		expect(JSON.parse(policies.get(BUCKET) ?? '{}').Statement[0].Action).toEqual(['s3:GetObject']);
		expect(objects.get('uploads/test/hello.txt')?.body.toString('utf8')).toBe(
			'hello from the uploads test'
		);
		expect(objects.get('uploads/test/hello.txt')?.contentType).toBe('text/plain');

		const object = await getUploadObject('uploads/test/hello.txt');
		expect(new TextDecoder().decode(object.body)).toBe('hello from the uploads test');
		expect(object.contentType).toBe('text/plain');
		expect(object.contentLength).toBe(payload.length);
		expect(object.etag).toBe('"test-etag"');
	});

	it('maps a missing key to "Object not found"', async () => {
		const { getUploadObject } = await import('../src/lib/server/object-storage');

		await expect(getUploadObject('uploads/missing.txt')).rejects.toThrow('Object not found');
	});

	it('reports healthy storage once the bucket is ready', async () => {
		const { getObjectStorageHealth } = await import('../src/lib/server/object-storage');

		await expect(getObjectStorageHealth()).resolves.toEqual({
			configured: true,
			available: true,
			bucket: BUCKET
		});
	});
});
