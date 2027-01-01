import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const script = join(process.cwd(), 'scripts/check-deploy-mail.mjs');
let dir: string;

async function check(...configs: object[]) {
	const files = await Promise.all(
		configs.map(async (config, index) => {
			const file = join(dir, `wrangler-${index}-${Math.random().toString(36).slice(2)}.jsonc`);
			await writeFile(file, JSON.stringify({ main: 'worker.js', ...config }));
			return file;
		})
	);
	try {
		const { stdout, stderr } = await run('node', [script, ...files]);
		return { code: 0, out: stdout + stderr };
	} catch (error) {
		const failure = error as { code: number; stdout: string; stderr: string };
		return { code: failure.code, out: failure.stdout + failure.stderr };
	}
}

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'kb-mail-check-'));
});
afterAll(async () => {
	await rm(dir, { recursive: true, force: true });
});

describe.concurrent('check:deploy mail settings', () => {
	it('passes the repository configs and lists the dashboard names', async () => {
		const { stdout } = await run('node', [script]);
		expect(stdout).toContain('knowledgebasket: ORIGIN, EMAIL_FROM');
		expect(stdout).toContain('knowledgebasket-ingestion: ORIGIN, EMAIL_FROM');
	}, 30_000);

	it('fails an environment that sends mail without ORIGIN or EMAIL_FROM in its vars', async () => {
		const result = await check({
			name: 'kb',
			send_email: [{ name: 'EMAIL' }],
			env: {
				staging: {
					name: 'kb-staging',
					vars: { ORIGIN: 'https://staging.example.org' },
					send_email: [{ name: 'EMAIL' }]
				}
			},
			vars: { ORIGIN: 'https://example.org', EMAIL_FROM: 'noreply@example.org' }
		});
		expect(result.code).toBe(1);
		expect(result.out).toContain('FAIL  kb-staging');
		expect(result.out).toContain('EMAIL_FROM is not set');
		expect(result.out).toContain('ok    kb (');
	}, 30_000);

	it('fails a placeholder sender and a non-https origin', async () => {
		const result = await check({
			name: 'kb',
			send_email: [{ name: 'EMAIL' }],
			vars: { ORIGIN: 'http://example.org/', EMAIL_FROM: 'noreply@staging.invalid' }
		});
		expect(result.code).toBe(1);
		expect(result.out).toContain('ORIGIN must be an https origin');
		expect(result.out).toContain('EMAIL_FROM is a placeholder');
	}, 30_000);

	it('passes an environment that sends no mail', async () => {
		const result = await check({ name: 'kb', vars: { ORIGIN: 'https://example.org' } });
		expect(result.code).toBe(0);
	}, 30_000);
});
