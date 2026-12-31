#!/usr/bin/env node

// Copies objects from an S3-compatible source bucket (MinIO) and an optional local resources
// directory (stored under `resources/`) into an S3-compatible destination bucket (R2).
// Endpoints and credentials come from env vars only. By default only objects linked from a
// record (read from DATABASE_URL, any status: pending and hidden records keep their files) or
// under an always-public prefix are copied. A linked file missing from both buckets fails the
// run unless it is listed in the --known-missing file (one key per line).
//
// --to-old-site is for a copy back into the old site's bucket (R2 as SOURCE_S3_*, the old bucket
// as R2_*). The old site serves every object in its bucket to anyone, cached for a year, so only
// files the new site's file route would show anyone are copied: the same rule, from
// scripts/lib/media-policy.mjs. Files of pending, hidden or rejected records, and files linked
// only from plain text, are listed as left out, and every object already in the old bucket that
// the rule does not make public is listed, whichever site uploaded it.
//
//   node scripts/copy-bucket-to-r2.mjs [--dry-run | --check-only] [--resources-dir <path>]
//     [--to-old-site] [--verify-sample <n>] [--include-unlinked] [--public-prefix <prefix>]...
//     [--storage-host <host>]... [--known-missing <file>]
//
// An object counts as already copied when both plain MD5 ETags and its serving headers match;
// a multipart or missing ETag is copied again and its content compared by sha256 at the end
// (see scripts/lib/bucket-copy-plan.mjs).

import 'dotenv/config';
import {
	GetObjectCommand,
	HeadObjectCommand,
	ListObjectsV2Command,
	PutObjectCommand,
	S3Client
} from '@aws-sdk/client-s3';
import { createHash, randomInt } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, relative, resolve } from 'node:path';
import postgres from 'postgres';
import {
	compareInventory,
	DEFAULT_PUBLIC_PREFIXES,
	partitionInventory,
	planCopy,
	readStoredKeys,
	servingDifferences,
	storageHostMatcher,
	unexplainedMissing
} from './lib/bucket-copy-plan.mjs';
import {
	exposedInOldBucket,
	policyHostMatcher,
	PUBLIC_MEDIA_PREFIXES,
	readPublishedKeys
} from './lib/media-policy.mjs';

const REQUIRED_ENV = [
	'SOURCE_S3_ENDPOINT',
	'SOURCE_S3_ACCESS_KEY_ID',
	'SOURCE_S3_SECRET_ACCESS_KEY',
	'SOURCE_S3_BUCKET',
	'R2_ENDPOINT',
	'R2_ACCESS_KEY_ID',
	'R2_SECRET_ACCESS_KEY',
	'R2_BUCKET'
];
const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
if (missing.length) {
	console.error(`Missing env vars: ${missing.join(', ')}`);
	process.exit(1);
}

const args = process.argv.slice(2);
function flagValue(name) {
	const index = args.findIndex((arg) => arg === name || arg.startsWith(`${name}=`));
	if (index === -1) return undefined;
	return args[index].includes('=') ? args[index].split('=').slice(1).join('=') : args[index + 1];
}

const dryRun = args.includes('--dry-run');
// Compares source and destination without copying, e.g. just before cutover.
const checkOnly = args.includes('--check-only');
// Copies every object, linked or not (the behaviour before the published-record filter).
const includeUnlinked = args.includes('--include-unlinked');
const toOldSite = args.includes('--to-old-site');
if (toOldSite && includeUnlinked) {
	console.error(
		'--include-unlinked cannot be used with --to-old-site: the old site would show every file to anyone.'
	);
	process.exit(1);
}
const cliPublicPrefixes = args.flatMap((arg, index) => {
	if (arg.startsWith('--public-prefix=')) return [arg.slice('--public-prefix='.length)];
	if (arg === '--public-prefix' && args[index + 1]) return [args[index + 1]];
	return [];
});
if (toOldSite && cliPublicPrefixes.length) {
	console.error(
		"--public-prefix cannot be used with --to-old-site: the old bucket follows the new site's file rule (scripts/lib/media-policy.mjs)."
	);
	process.exit(1);
}
const publicPrefixes = toOldSite
	? PUBLIC_MEDIA_PREFIXES
	: cliPublicPrefixes.length
		? cliPublicPrefixes
		: DEFAULT_PUBLIC_PREFIXES;
function hostOf(value) {
	try {
		return value ? [new URL(value).host] : [];
	} catch {
		return [];
	}
}
// Absolute links count as this site's files only on these hosts (and local ones): the new and
// old asset hosts, the site itself, and any named with --storage-host or LEGACY_ASSET_HOSTS.
const legacyHosts = [
	...(process.env.LEGACY_ASSET_HOSTS ?? '').split(/[\s,]+/),
	...args.flatMap((arg, index) => {
		if (arg.startsWith('--storage-host=')) return [arg.slice('--storage-host='.length)];
		if (arg === '--storage-host' && args[index + 1]) return [args[index + 1]];
		return [];
	})
].filter((host) => host.trim());
const storageHosts = [
	...hostOf(process.env.PUBLIC_ASSET_BASE_URL),
	...hostOf(process.env.ORIGIN),
	...legacyHosts
];
const isStorageHost = storageHostMatcher(storageHosts);
// The hosts the new site's file route trusts, for the same public/private decision.
const isPolicyHost = policyHostMatcher({
	assetBaseUrl: process.env.PUBLIC_ASSET_BASE_URL,
	siteOrigin: process.env.ORIGIN
});
if (!includeUnlinked && !process.env.DATABASE_URL) {
	console.error(
		'DATABASE_URL is not set, so the script cannot tell which objects are linked from a record. Set it, or pass --include-unlinked to copy every object.'
	);
	process.exit(1);
}
// Without the old storage host, files linked only through it are not seen as linked: the copy
// leaves them out, the comparison never checks them, and the link rewrite then points them at a
// key that was never copied.
if (!includeUnlinked && !legacyHosts.length) {
	console.error(
		'Name the old storage host with LEGACY_ASSET_HOSTS=<host> (the same value the link rewrite uses) or --storage-host <host>. Without it, files linked through that host are missed.'
	);
	process.exit(1);
}
const resourcesDir = flagValue('--resources-dir') ?? process.env.KB_RESOURCES_PATH;
const knownMissingFile = flagValue('--known-missing');
const verifySample = Number(flagValue('--verify-sample') ?? 0);
if (!Number.isInteger(verifySample) || verifySample < 0) {
	console.error('--verify-sample must be a whole number.');
	process.exit(1);
}

const RESOURCES_PREFIX = 'resources/';
const CONCURRENCY = 8;
const env = process.env;

function client(prefix, region) {
	return new S3Client({
		region,
		endpoint: env[`${prefix}_ENDPOINT`],
		forcePathStyle: true,
		credentials: {
			accessKeyId: env[`${prefix}_ACCESS_KEY_ID`],
			secretAccessKey: env[`${prefix}_SECRET_ACCESS_KEY`]
		},
		// R2 and MinIO do not need the SDK's default streaming checksums.
		requestChecksumCalculation: 'WHEN_REQUIRED',
		responseChecksumValidation: 'WHEN_REQUIRED'
	});
}

const source = client('SOURCE_S3', env.SOURCE_S3_REGION || 'us-east-1');
const destination = client('R2', 'auto');
const sourceBucket = env.SOURCE_S3_BUCKET;
const destinationBucket = env.R2_BUCKET;

const CONTENT_TYPES = {
	'.pdf': 'application/pdf',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.png': 'image/png',
	'.webp': 'image/webp',
	'.gif': 'image/gif',
	'.svg': 'image/svg+xml',
	'.txt': 'text/plain',
	'.csv': 'text/csv',
	'.doc': 'application/msword',
	'.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	'.xls': 'application/vnd.ms-excel',
	'.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	'.ppt': 'application/vnd.ms-powerpoint',
	'.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	'.zip': 'application/zip',
	'.mp3': 'audio/mpeg',
	'.mp4': 'video/mp4'
};

// Network errors name the host; keep endpoints and credentials out of the output.
const SECRET_NAMES = [...REQUIRED_ENV.filter((name) => !name.endsWith('_BUCKET')), 'DATABASE_URL'];
const SECRET_VALUES = SECRET_NAMES.filter((name) => env[name]).flatMap((name) => {
	const value = env[name];
	try {
		const url = new URL(value);
		return [value, url.host, url.hostname];
	} catch {
		return [value];
	}
});

function redactSecrets(message) {
	for (const value of SECRET_VALUES) message = message.replaceAll(value, '<redacted>');
	return message;
}

function describeError(error) {
	return redactSecrets(`${error?.name ?? 'Error'}: ${error?.message ?? error}`);
}

function contentTypeFor(filePath) {
	return CONTENT_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

async function listBucket(s3, bucket) {
	const objects = new Map();
	let ContinuationToken;
	do {
		const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken }));
		for (const object of page.Contents ?? []) {
			objects.set(object.Key, {
				key: object.Key,
				size: object.Size ?? 0,
				etag: object.ETag,
				lastModified: object.LastModified
			});
		}
		ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
	} while (ContinuationToken);
	return objects;
}

async function collectFiles(dir) {
	const files = [];
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		if (entry.name.startsWith('.')) continue;
		const absolute = resolve(dir, entry.name);
		if (entry.isDirectory()) files.push(...(await collectFiles(absolute)));
		else if (entry.isFile()) files.push(absolute);
	}
	return files;
}

async function md5File(filePath) {
	const hash = createHash('md5');
	for await (const chunk of createReadStream(filePath)) hash.update(chunk);
	return hash.digest('hex');
}

/** Every source object: `{ key, size, etag, lastModified, filePath? }`. Local files have a `filePath`. */
async function buildInventory() {
	const items = new Map(await listBucket(source, sourceBucket));

	if (resourcesDir) {
		const root = resolve(resourcesDir);
		for (const filePath of await collectFiles(root)) {
			const key = `${RESOURCES_PREFIX}${relative(root, filePath).replace(/\\/g, '/')}`;
			if (items.has(key)) throw new Error(`Key ${key} exists in the bucket and the resources dir.`);
			const info = await stat(filePath);
			items.set(key, {
				key,
				size: info.size,
				etag: await md5File(filePath),
				lastModified: info.mtime,
				filePath
			});
		}
	}
	return [...items.values()];
}

/**
 * The bucket keys to copy (every row's, or with --to-old-site the keys the file route makes
 * public), and every row's keys for the report. Read-only.
 */
async function readLinkedKeys() {
	const sql = postgres(env.DATABASE_URL, { max: 1, onnotice: () => {} });
	try {
		return await sql.begin('read only', async (tx) => {
			const unsupportedAddresses = new Set();
			const stored = await readStoredKeys(tx, isStorageHost, undefined, unsupportedAddresses);
			return {
				copied: toOldSite ? await readPublishedKeys(tx, isPolicyHost) : stored,
				referenced: toOldSite ? stored : null,
				unsupportedAddresses
			};
		});
	} finally {
		await sql.end({ timeout: 5 });
	}
}

function bytes(items) {
	return items.reduce((sum, item) => sum + item.size, 0);
}

async function copyItem(item) {
	if (item.filePath) {
		await destination.send(
			new PutObjectCommand({
				Bucket: destinationBucket,
				Key: item.key,
				Body: createReadStream(item.filePath),
				ContentLength: item.size,
				ContentType: contentTypeFor(item.filePath)
			})
		);
		return;
	}

	const object = await source.send(new GetObjectCommand({ Bucket: sourceBucket, Key: item.key }));
	await destination.send(
		new PutObjectCommand({
			Bucket: destinationBucket,
			Key: item.key,
			Body: object.Body,
			ContentLength: object.ContentLength ?? item.size,
			ContentType: object.ContentType,
			CacheControl: object.CacheControl,
			ContentDisposition: object.ContentDisposition,
			ContentEncoding: object.ContentEncoding,
			Metadata: object.Metadata
		})
	);
}

async function runPool(items, worker) {
	let next = 0;
	const failures = [];
	await Promise.all(
		Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
			while (next < items.length) {
				const item = items[next++];
				try {
					await worker(item);
				} catch (error) {
					failures.push(item.key);
					console.error(`Failed ${item.key}: ${describeError(error)}`);
				}
			}
		})
	);
	return failures;
}

/**
 * Keys whose destination copy serves different headers than the source, or, for keys in
 * `hashKeys` (the ETags cannot decide), holds different bytes by sha256. A key that cannot be
 * read on either side counts as differing.
 */
async function contentMismatches(items, hashKeys = new Set()) {
	const differing = [];
	const unreadable = await runPool(items, async (item) => {
		const [expected, actual] = await Promise.all([
			item.filePath
				? { ContentType: contentTypeFor(item.filePath) }
				: source.send(new HeadObjectCommand({ Bucket: sourceBucket, Key: item.key })),
			destination.send(new HeadObjectCommand({ Bucket: destinationBucket, Key: item.key }))
		]);
		const fields = servingDifferences(expected, actual);
		if (fields.length) {
			differing.push(item.key);
			console.log(`serving headers differ (${fields.join(', ')}): ${item.key}`);
			return;
		}
		if (!hashKeys.has(item.key)) return;
		const [expectedHash, actualHash] = await Promise.all([
			sourceHash(item),
			destinationHash(item.key)
		]);
		if (expectedHash !== actualHash) {
			differing.push(item.key);
			console.log(`content differs (sha256): ${item.key}`);
		}
	});
	return [...differing, ...unreadable];
}

/** Compares every source object with the destination by the same rule as the copy plan. */
async function compare(inventory, destinationObjects) {
	const result = compareInventory(inventory, destinationObjects);
	console.table(result.rows);
	if (result.otherPrefixes.length) {
		console.log(`Destination-only prefixes (not compared): ${result.otherPrefixes.join(', ')}`);
	}
	if (result.extra.length) {
		console.log(
			`${result.extra.length} destination objects outside the copied set (not compared).`
		);
	}
	for (const key of result.missing) console.log(`missing in destination: ${key}`);
	for (const key of result.different) console.log(`content differs in destination: ${key}`);
	const present = inventory.filter((item) => destinationObjects.has(item.key));
	const mismatches = await contentMismatches(present, new Set(result.unverified));
	console.log(
		`Checked serving headers of ${present.length} objects and the sha256 of ${result.unverified.length} whose ETags cannot decide; ${mismatches.length} differ.`
	);
	return result.ok && mismatches.length === 0;
}

async function sha256(stream) {
	const hash = createHash('sha256');
	for await (const chunk of stream) hash.update(chunk);
	return hash.digest('hex');
}

async function sourceHash(item) {
	if (item.filePath) return sha256(createReadStream(item.filePath));
	const object = await source.send(new GetObjectCommand({ Bucket: sourceBucket, Key: item.key }));
	return sha256(object.Body);
}

async function destinationHash(key) {
	const object = await destination.send(
		new GetObjectCommand({ Bucket: destinationBucket, Key: key })
	);
	return sha256(object.Body);
}

async function verify(inventory, count) {
	const pool = [...inventory];
	const sample = [];
	while (sample.length < count && pool.length) {
		sample.push(pool.splice(randomInt(pool.length), 1)[0]);
	}

	let failures = 0;
	for (const item of sample) {
		const copied = await destination.send(
			new GetObjectCommand({ Bucket: destinationBucket, Key: item.key })
		);
		let expectedType;
		let expectedHash;
		if (item.filePath) {
			expectedType = contentTypeFor(item.filePath);
			expectedHash = createHash('sha256')
				.update(await readFile(item.filePath))
				.digest('hex');
		} else {
			const original = await source.send(
				new GetObjectCommand({ Bucket: sourceBucket, Key: item.key })
			);
			expectedType = original.ContentType;
			expectedHash = await sha256(original.Body);
		}
		const actualHash = await sha256(copied.Body);
		const ok = actualHash === expectedHash && copied.ContentType === expectedType;
		if (!ok) failures += 1;
		console.log(
			`${ok ? 'ok      ' : 'MISMATCH'} ${item.key} sha256=${actualHash.slice(0, 12)} type=${copied.ContentType}${ok ? '' : ` (expected sha256=${expectedHash.slice(0, 12)} type=${expectedType})`}`
		);
	}
	console.log(`Verified ${sample.length - failures}/${sample.length} sampled objects.`);
	return failures === 0;
}

async function main() {
	console.log(
		`${checkOnly ? 'Comparing' : 'Copying'} bucket ${sourceBucket}${resourcesDir ? ` and the resources dir (as ${RESOURCES_PREFIX})` : ''} to bucket ${destinationBucket}${dryRun ? ' (dry run, nothing is copied)' : ''}.`
	);

	const sourceInventory = await buildInventory();
	const existing = await listBucket(destination, destinationBucket);
	let inventory = sourceInventory;
	let unexplained = [];
	if (!includeUnlinked) {
		const { copied, referenced, unsupportedAddresses } = await readLinkedKeys();
		for (const address of unsupportedAddresses) {
			console.warn(
				`warning: stored media outside /uploads/, /kb-uploads/ or /resources/: ${redactSecrets(address)}`
			);
		}
		const { linked, unlinked, missing, destinationOnly } = partitionInventory(
			sourceInventory,
			copied,
			publicPrefixes,
			existing
		);
		inventory = linked;
		const which = toOldSite ? 'a publicly visible record' : 'any record';
		for (const item of unlinked) {
			const reason = referenced?.has(item.key)
				? 'not public on the new site (unpublished record or plain-text link)'
				: `not linked from ${which}`;
			console.log(`${reason}, left out: ${item.key} (${item.size} bytes)`);
		}
		console.log(
			`${unlinked.length} objects (${bytes(unlinked)} bytes) not linked from ${which} are left out; ${linked.length} are linked or under ${publicPrefixes.join(', ')}.`
		);
		if (toOldSite) {
			// Every object in the old bucket, including ones only the old site ever had.
			const exposed = exposedInOldBucket(existing.keys(), copied);
			for (const key of exposed) console.log(`in the old bucket but not public: ${key}`);
			if (exposed.length) {
				console.log(
					`${exposed.length} objects in the old bucket are not public on the new site (nothing is deleted), and the old site shows them to anyone. Remove them there.`
				);
			}
		} else {
			const alreadyCopied = unlinked.filter((item) => existing.has(item.key));
			for (const item of alreadyCopied) console.log(`in destination but not linked: ${item.key}`);
			if (alreadyCopied.length) {
				console.log(
					`${alreadyCopied.length} unlinked objects are already in the destination (nothing is deleted). The site serves them only to moderators and admins.`
				);
			}
		}
		for (const key of destinationOnly) console.log(`only in the destination: ${key}`);
		if (destinationOnly.length) {
			console.log(
				`${destinationOnly.length} linked files exist only in the destination (uploaded on the new site; the old site would not have them).`
			);
		}
		unexplained = unexplainedMissing(
			missing,
			knownMissingFile ? await readFile(knownMissingFile, 'utf8') : ''
		);
		for (const key of missing) {
			console.warn(
				`${unexplained.includes(key) ? 'error' : 'known'}: linked from a record but missing in the source and the destination: ${key}`
			);
		}
		if (unexplained.length) {
			console.error(
				`${unexplained.length} linked files are missing in both buckets and not listed in --known-missing. Find them, or list the ones accepted as lost.`
			);
		}
	}
	let toCopy = [];
	if (!checkOnly) {
		const plan = planCopy(inventory, existing);
		// Same bytes but different headers (say a content type fixed on the source) is copied again.
		const stale = new Set(await contentMismatches(plan.present));
		toCopy = [...plan.toCopy, ...plan.present.filter((item) => stale.has(item.key))];
	}
	const bytesToCopy = bytes(toCopy);

	for (const item of toCopy) {
		console.log(
			`${dryRun ? 'would copy' : 'copy'} ${item.key} (${item.size} bytes${item.filePath ? ', local file' : ''})`
		);
	}
	if (!checkOnly) {
		console.log(
			`${inventory.length} objects found; ${toCopy.length} to copy (${bytesToCopy} bytes); ${inventory.length - toCopy.length} already present with the same content and headers.`
		);
	}
	if (dryRun) {
		if (unexplained.length) process.exit(1);
		return;
	}

	const failures = await runPool(toCopy, copyItem);
	if (!checkOnly) {
		console.log(`Copied ${toCopy.length - failures.length} objects; ${failures.length} failed.`);
	}

	const countsMatch = await compare(inventory, await listBucket(destination, destinationBucket));
	const sampleMatches = verifySample > 0 ? await verify(inventory, verifySample) : true;

	if (failures.length || !countsMatch || !sampleMatches || unexplained.length) {
		console.error('Copy is incomplete or does not match the source.');
		process.exit(1);
	}
	console.log('Source and destination match.');
}

main().catch((error) => {
	console.error(describeError(error));
	process.exit(1);
});
