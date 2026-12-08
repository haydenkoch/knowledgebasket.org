#!/usr/bin/env node
// Marks drizzle/0000_baseline.sql as already applied on a database whose schema was
// created by the old deploy-time `drizzle-kit push --force` (i.e. production before KB-3).
//
// Dry run by default. Pass --apply to write the single bookkeeping row.
//
//   pnpm db:baseline            # report only
//   pnpm db:baseline --apply    # record the baseline as applied
//
// It only touches drizzle.__drizzle_migrations (the table drizzle-kit migrate reads).
// It never changes the public schema. It refuses to run if any table or column from the
// baseline snapshot is missing, because then the database does not match the baseline.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import postgres from 'postgres';

const apply = process.argv.includes('--apply');
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');

const migrationsDir = new URL('../drizzle/', import.meta.url);
const journal = JSON.parse(readFileSync(new URL('meta/_journal.json', migrationsDir), 'utf8'));
const entry = journal.entries.find((e) => e.idx === 0);
if (!entry || !entry.tag.endsWith('_baseline')) {
	throw new Error('drizzle/meta/_journal.json idx 0 is not the baseline migration');
}
// Same hash drizzle's migrator stores: sha256 of the raw migration file.
const sqlText = readFileSync(new URL(`${entry.tag}.sql`, migrationsDir), 'utf8');
const hash = createHash('sha256').update(sqlText).digest('hex');
const snapshot = JSON.parse(
	readFileSync(new URL('meta/0000_snapshot.json', migrationsDir), 'utf8')
);

const sql = postgres(url, { max: 1, onnotice: () => {} });

try {
	const { host, pathname } = new URL(url);
	console.log(`[baseline] target: ${host}${pathname}`);
	console.log(
		`[baseline] migration: ${entry.tag} (created_at ${entry.when}, hash ${hash.slice(0, 12)}…)`
	);

	const [{ exists: hasTable }] = await sql`
		select to_regclass('drizzle.__drizzle_migrations') is not null as exists`;
	if (hasTable) {
		const rows = await sql`
			select id, hash, created_at from drizzle.__drizzle_migrations order by created_at desc`;
		if (rows.some((r) => r.hash === hash || Number(r.created_at) >= entry.when)) {
			console.log('[baseline] already recorded; nothing to do.');
			process.exit(0);
		}
		if (rows.length) {
			console.log(
				`[baseline] ${rows.length} older migration row(s) present (pre-KB-3 history); keeping them.`
			);
		}
	}

	// Every baseline table and column must already exist, or the DB is not at the baseline.
	const cols = await sql`
		select table_name, column_name from information_schema.columns where table_schema = 'public'`;
	const have = new Set(cols.map((c) => `${c.table_name}.${c.column_name}`));
	const missing = [];
	for (const table of Object.values(snapshot.tables)) {
		for (const column of Object.keys(table.columns)) {
			if (!have.has(`${table.name}.${column}`)) missing.push(`${table.name}.${column}`);
		}
	}
	if (have.size === 0) {
		console.error(
			'[baseline] public schema is empty. Run `pnpm db:migrate` instead of baselining.'
		);
		process.exit(1);
	}
	if (missing.length) {
		console.error(`[baseline] REFUSING: ${missing.length} baseline column(s) missing:`);
		for (const m of missing) console.error(`  - ${m}`);
		process.exit(1);
	}
	console.log(
		`[baseline] all ${Object.keys(snapshot.tables).length} baseline tables and their columns exist.`
	);

	if (!apply) {
		console.log('[baseline] dry run. Re-run with --apply to record the baseline as applied.');
		process.exit(0);
	}

	await sql.begin(async (tx) => {
		await tx`create schema if not exists drizzle`;
		await tx`create table if not exists drizzle.__drizzle_migrations (
			id serial primary key, hash text not null, created_at bigint)`;
		await tx`insert into drizzle.__drizzle_migrations (hash, created_at) values (${hash}, ${entry.when})`;
	});
	console.log('[baseline] recorded. `pnpm db:migrate` will now skip the baseline.');
} finally {
	await sql.end();
}
