import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Review 3, P2-6: with the old storage host missing from its environment, the copy skipped files
// linked only through that host and still reported "Source and destination match.".
describe('bucket copy host check', () => {
	const script = resolve('scripts/copy-bucket-to-r2.mjs');
	// Exits before any network or database call; unreachable endpoints make that certain.
	const env = {
		PATH: process.env.PATH ?? '',
		SOURCE_S3_ENDPOINT: 'http://127.0.0.1:9',
		SOURCE_S3_ACCESS_KEY_ID: 'x',
		SOURCE_S3_SECRET_ACCESS_KEY: 'x',
		SOURCE_S3_BUCKET: 'source',
		R2_ENDPOINT: 'http://127.0.0.1:9',
		R2_ACCESS_KEY_ID: 'x',
		R2_SECRET_ACCESS_KEY: 'x',
		R2_BUCKET: 'destination',
		DATABASE_URL: 'postgres://nobody@127.0.0.1:9/none',
		PUBLIC_ASSET_BASE_URL: 'https://assets.example.org/uploads'
	};
	const run = (extraEnv: Record<string, string>, args: string[] = []) =>
		spawnSync(process.execPath, [script, '--dry-run', ...args], {
			// No .env file here for dotenv to load.
			cwd: mkdtempSync(join(tmpdir(), 'kb-copy-')),
			env: { ...env, ...extraEnv },
			encoding: 'utf8',
			timeout: 20_000
		});

	it('refuses to run without the old storage host', () => {
		const result = run({});
		expect(result.status).toBe(1);
		expect(result.stderr).toContain('LEGACY_ASSET_HOSTS');
	});

	it('goes past the check when the host is named', () => {
		for (const result of [
			run({ LEGACY_ASSET_HOSTS: 'old-bucket.example.com' }),
			run({}, ['--storage-host', 'old-bucket.example.com'])
		]) {
			expect(result.stderr).not.toContain('Name the old storage host');
		}
	});
});
