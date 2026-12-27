#!/usr/bin/env node

import 'dotenv/config';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { readFile, readdir, stat } from 'node:fs/promises';
import { extname, relative, resolve } from 'node:path';

const { R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = process.env;

if (!R2_ENDPOINT || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET) {
	console.error(
		'R2 env vars not set. Need: R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET'
	);
	process.exit(1);
}

const ROOT = process.cwd();
const LANDSCAPE_ROOT = resolve(ROOT, 'static', 'images', 'landscapes');
const STATIC_UPLOADS_ROOT = resolve(ROOT, 'static', 'uploads');
const DEFAULT_LOGO_PATH = resolve(ROOT, 'static', 'images', 'logo.png');
const LANDSCAPE_WIDTH_DIRS = ['320', '640', '960', '1280', '1920'];

const s3 = new S3Client({
	region: 'auto',
	endpoint: R2_ENDPOINT,
	forcePathStyle: true,
	credentials: {
		accessKeyId: R2_ACCESS_KEY_ID,
		secretAccessKey: R2_SECRET_ACCESS_KEY
	}
});

function contentTypeFor(filePath) {
	switch (extname(filePath).toLowerCase()) {
		case '.jpg':
		case '.jpeg':
			return 'image/jpeg';
		case '.png':
			return 'image/png';
		case '.webp':
			return 'image/webp';
		default:
			return 'application/octet-stream';
	}
}

async function collectFiles(dir) {
	const entries = await readdir(dir, { withFileTypes: true });
	const files = [];

	for (const entry of entries) {
		if (entry.name.startsWith('.')) continue;
		const absolute = resolve(dir, entry.name);
		if (entry.isDirectory()) {
			files.push(...(await collectFiles(absolute)));
		} else if (entry.isFile()) {
			files.push(absolute);
		}
	}

	return files;
}

async function uploadFile(filePath, objectKey) {
	const body = await readFile(filePath);
	await s3.send(
		new PutObjectCommand({
			Bucket: R2_BUCKET,
			Key: objectKey,
			Body: body,
			ContentType: contentTypeFor(filePath),
			CacheControl: 'public, max-age=31536000, immutable'
		})
	);
	console.log(`Synced ${objectKey}`);
}

async function syncLandscapes() {
	for (const width of LANDSCAPE_WIDTH_DIRS) {
		const widthDir = resolve(LANDSCAPE_ROOT, width);
		try {
			const widthStat = await stat(widthDir);
			if (!widthStat.isDirectory()) continue;
		} catch (error) {
			if (error.code !== 'ENOENT') throw error;
			continue;
		}

		const files = await collectFiles(widthDir);
		for (const filePath of files) {
			const fileName = relative(widthDir, filePath).replace(/\\/g, '/');
			await uploadFile(filePath, `placeholders/landscapes/${width}/${fileName}`);
		}
	}
}

async function syncLegacyUploads() {
	try {
		const uploadsStat = await stat(STATIC_UPLOADS_ROOT);
		if (!uploadsStat.isDirectory()) return;
	} catch (error) {
		if (error.code !== 'ENOENT') throw error;
		return;
	}

	const files = await collectFiles(STATIC_UPLOADS_ROOT);
	for (const filePath of files) {
		const objectKey = relative(STATIC_UPLOADS_ROOT, filePath).replace(/\\/g, '/');
		await uploadFile(filePath, objectKey);
	}
}

async function syncDefaultLogo() {
	try {
		await stat(DEFAULT_LOGO_PATH);
	} catch (error) {
		if (error.code === 'ENOENT') return;
		throw error;
	}
	await uploadFile(DEFAULT_LOGO_PATH, 'system/logo.png');
}

async function main() {
	await syncLandscapes();
	await syncLegacyUploads();
	await syncDefaultLogo();
	console.log('R2 image sync complete.');
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
