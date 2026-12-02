// Restore image objects only. Never serve the backup directory or its database files.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';

const origin = new URL(process.env.PUBLIC_ASSET_BASE_URL ?? '');
assert.equal(origin.origin, 'https://knowledgebasket.local', 'This restore is local only.');
assert.equal(origin.pathname.replace(/\/$/, ''), '/media');
const checkout = await realpath(process.cwd());
const backup = await realpath(process.argv[2] ?? '');
assert.ok(backup !== checkout && !backup.startsWith(checkout + path.sep));
const manifest = JSON.parse(await readFile(path.join(backup, 'media-manifest.json'), 'utf8'));
assert.equal(manifest.bucket, 'kb-uploads');
const targetRoot = path.join(checkout, 'static', 'media');
await mkdir(targetRoot, { recursive: true });
assert.equal(await realpath(targetRoot), targetRoot, 'Refusing a symlinked media destination.');
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
let restored = 0,
	unchanged = 0,
	skipped = 0;
for (const record of manifest.records) {
	if (!/\.(?:jpe?g|png|webp|gif|avif|svg)$/i.test(record.key)) {
		skipped++;
		continue;
	}
	assert.ok(
		!record.key.startsWith('/') &&
			!record.key.includes('\\') &&
			!record.key.split('/').some((part) => !part || part === '.' || part === '..')
	);
	assert.match(record.filename, /^[a-f0-9]{64}$/);
	const source = path.join(backup, 'media', record.filename);
	assert.ok(!(await lstat(source)).isSymbolicLink());
	const bytes = await readFile(source);
	assert.equal(bytes.length, record.bytes);
	assert.equal(digest(bytes), record.sha256, 'Backup image checksum mismatch.');
	if (/\.svg$/i.test(record.key)) {
		assert.ok(
			!/<\s*(?:script|foreignObject|iframe)|\bon\w+\s*=|<!ENTITY|<!DOCTYPE|(?:javascript|data|https?):/i.test(
				bytes.toString('utf8').replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '')
			),
			'Review SVG before restoring active content.'
		);
	}
	const destination = path.join(targetRoot, record.key);
	await mkdir(path.dirname(destination), { recursive: true });
	assert.equal(
		await realpath(path.dirname(destination)),
		path.dirname(destination),
		'Refusing a symlinked media directory.'
	);
	try {
		await writeFile(destination, bytes, { flag: 'wx', mode: 0o600 });
		restored++;
	} catch (error) {
		if (error.code !== 'EEXIST') throw error;
		assert.ok(!(await lstat(destination)).isSymbolicLink());
		assert.equal(
			digest(await readFile(destination)),
			record.sha256,
			'Existing local media differs; not overwritten.'
		);
		unchanged++;
	}
}
console.log(JSON.stringify({ restored, unchanged, skipped, destination: targetRoot }));
