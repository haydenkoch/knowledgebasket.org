// Owner-approved backup of current MinIO objects. No remote writes or deletes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { S3Client, GetObjectCommand, paginateListObjectsV2 } from '@aws-sdk/client-s3';

process.umask(0o077);
assert.equal(process.argv[2], '--authorized-production-readonly');
const destination = await realpath(process.argv[3] ?? '');
const checkout = await realpath(process.cwd());
assert.ok(destination !== checkout && !destination.startsWith(checkout + '/'));
assert.equal((await lstat(destination)).mode & 0o077, 0, 'Use a mode 0700 backup directory.');
let variables;
try {
	variables = JSON.parse(
		execFileSync(
			'railway',
			[
				'variable',
				'list',
				'-p',
				'89dce298-2706-4741-a1d5-31b93adc8e5b',
				'-e',
				'production',
				'-s',
				'knowledgebasket.org',
				'--json'
			],
			{
				encoding: 'utf8',
				stdio: ['ignore', 'pipe', 'pipe'],
				timeout: 25000
			}
		)
	);
} catch {
	throw new Error('Could not retrieve media configuration; raw output suppressed.');
}
assert.equal(variables.MINIO_BUCKET, 'kb-uploads');
const media = path.join(destination, 'media');
await mkdir(media, { mode: 0o700 }); // Refuse an existing backup; never overwrite it.
const client = new S3Client({
	region: 'us-east-1',
	endpoint: 'https://minio-production-5e8d.up.railway.app',
	forcePathStyle: true,
	maxAttempts: 2,
	requestHandler: { requestTimeout: 30000, connectionTimeout: 10000 },
	credentials: {
		accessKeyId: variables.MINIO_ACCESS_KEY,
		secretAccessKey: variables.MINIO_SECRET_KEY
	}
});
const records = [];
try {
	const objects = [];
	for await (const page of paginateListObjectsV2(
		{ client, pageSize: 1000 },
		{ Bucket: variables.MINIO_BUCKET },
		{ abortSignal: AbortSignal.timeout(15000) }
	)) {
		objects.push(...(page.Contents ?? []));
		assert.ok(objects.length <= 10000, 'Inventory exceeded approved small-site backup size.');
	}
	for (let offset = 0; offset < objects.length; offset += 3) {
		await Promise.all(
			objects.slice(offset, offset + 3).map(async (object) => {
				assert.ok(object.Key && object.ETag);
				// Hash filenames so object keys cannot escape the backup directory.
				const filename = createHash('sha256').update(object.Key).digest('hex');
				const response = await client.send(
					new GetObjectCommand({
						Bucket: variables.MINIO_BUCKET,
						Key: object.Key,
						IfMatch: object.ETag
					}),
					{ abortSignal: AbortSignal.timeout(60000) }
				);
				assert.ok(response.Body);
				const hash = createHash('sha256');
				let bytes = 0;
				await pipeline(
					response.Body,
					new Transform({
						transform(chunk, _, callback) {
							bytes += chunk.length;
							hash.update(chunk);
							callback(null, chunk);
						}
					}),
					createWriteStream(path.join(media, filename), { flags: 'wx', mode: 0o600 })
				);
				assert.equal(bytes, object.Size);
				records.push({
					key: object.Key,
					filename,
					bytes,
					etag: object.ETag,
					modifiedAt: object.LastModified?.toISOString(),
					sha256: hash.digest('hex')
				});
			})
		);
	}
	const manifest = {
		createdAt: new Date().toISOString(),
		bucket: variables.MINIO_BUCKET,
		count: records.length,
		bytes: records.reduce((sum, record) => sum + record.bytes, 0),
		scope:
			'Current objects only, not historical versions. Each GET used the listed ETag as an If-Match condition.',
		records: records.sort((a, b) => a.key.localeCompare(b.key))
	};
	await writeFile(
		path.join(destination, 'media-manifest.json'),
		JSON.stringify(manifest, null, 2) + '\n',
		{ mode: 0o600, flag: 'wx' }
	);
	console.log(
		JSON.stringify({
			directory: media,
			count: manifest.count,
			bytes: manifest.bytes,
			verification: 'All object sizes matched; per-file SHA-256 hashes recorded.'
		})
	);
} catch (error) {
	throw new Error(
		`Media backup failed (${error.name}); partial files retained privately, raw output suppressed.`
	);
} finally {
	client.destroy();
}
