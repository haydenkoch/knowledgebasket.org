import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const runner = fileURLToPath(new URL('../scripts/db-migrations.mjs', import.meta.url));
const baseUrl = process.env.DATABASE_URL;

describe.runIf(Boolean(baseUrl))('migration runner under a held table lock', () => {
	const name = `kb_migrate_lock_${process.pid}_${Date.now()}`;
	const scratchUrl = () => {
		const url = new URL(baseUrl!);
		url.pathname = `/${name}`;
		return url.href;
	};
	const migrate = () =>
		run(process.execPath, [runner], { env: { ...process.env, DATABASE_URL: scratchUrl() } });

	beforeAll(async () => {
		const admin = postgres(baseUrl!, { max: 1, onnotice: () => {} });
		await admin.unsafe(`create database ${name}`);
		await admin.end();
		await migrate();
	}, 60_000);

	afterAll(async () => {
		const admin = postgres(baseUrl!, { max: 1, onnotice: () => {} });
		await admin.unsafe(`drop database if exists ${name} with (force)`);
		await admin.end();
	});

	it('gives up within seconds and records nothing', async () => {
		const sql = postgres(scratchUrl(), { max: 2, onnotice: () => {} });
		try {
			// Make the newest migration pending again, then hold a lock every migration waits for,
			// whether it changes a table or only its rows.
			const [{ count: before }] =
				await sql`delete from drizzle.__drizzle_migrations where id = (select max(id) from drizzle.__drizzle_migrations) returning (select count(*)::int from drizzle.__drizzle_migrations) as count`;
			const tables = await sql<{ name: string }[]>`
				select quote_ident(tablename) as name from pg_tables where schemaname = 'public'`;
			let release!: () => void;
			const held = new Promise<void>((resolve) => (release = resolve));
			const reader = sql.begin(async (tx) => {
				await tx.unsafe(
					`lock table ${tables.map((t) => `public.${t.name}`).join(', ')} in share mode`
				);
				await held;
			});

			const started = Date.now();
			const failure = await migrate().then(
				() => null,
				(error: { stderr: string }) => error
			);
			const elapsed = Date.now() - started;
			release();
			await reader;

			expect(failure?.stderr).toMatch(/lock timeout/i);
			expect(elapsed).toBeLessThan(20_000);
			const [{ count: after }] =
				await sql`select count(*)::int as count from drizzle.__drizzle_migrations`;
			expect(after).toBe(before - 1);
		} finally {
			await sql.end();
		}
	}, 60_000);
});
