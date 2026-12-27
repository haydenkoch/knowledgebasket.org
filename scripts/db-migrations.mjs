import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import postgres from 'postgres';

const migrationDir = new URL('../drizzle/', import.meta.url);

async function readLedger(tx) {
	const [{ exists }] = await tx`
		select to_regclass('drizzle.__drizzle_migrations') is not null as exists`;
	return exists
		? await tx`select hash, created_at from drizzle.__drizzle_migrations order by created_at`
		: [];
}

function appliedCount(rows, migrations) {
	const baseline = migrations[0];
	let applied = 0;
	for (const { hash, created_at } of rows) {
		const when = Number(created_at);
		if (!Number.isSafeInteger(when) || when <= 0) {
			throw new Error('Migration ledger contains an invalid created_at.');
		}
		if (when < baseline.folderMillis && hash !== baseline.hash) continue;
		const expected = migrations[applied];
		if (expected?.folderMillis !== when || expected.hash !== hash) {
			throw new Error(`Migration ledger differs from committed history at created_at ${when}.`);
		}
		applied++;
	}
	return applied;
}

async function createLedger(tx) {
	await tx`create schema if not exists drizzle`;
	await tx`create table if not exists drizzle.__drizzle_migrations (
		id serial primary key, hash text not null, created_at bigint)`;
}

async function record(tx, migration) {
	await tx`insert into drizzle.__drizzle_migrations (hash, created_at)
		values (${migration.hash}, ${migration.folderMillis})`;
}

function baselineUrl(raw, variable) {
	const url = raw && URL.parse(raw);
	// pg_dump (libpq) and postgres.js must address the same database. Require an
	// explicit user, DNS name or IPv4 address, and database with no routing options.
	const tcp = /^postgres(?:ql)?:\/\/[^@/?#\\]+@[a-z0-9.-]+(?::\d+)?\/[a-z0-9_-]+(?:\?|$)/i;
	if (
		!url ||
		!tcp.test(raw) ||
		!url.username ||
		url.hash ||
		[...url.searchParams.keys()].some((name) => name !== 'sslmode')
	) {
		throw new Error(`${variable} must be an explicit single-host PostgreSQL URL for baselining.`);
	}
	url.port ||= '5432';
	return url;
}

async function baselineTarget(tx, applied, baseline, target, apply) {
	if (applied > 1) throw new Error('This database already has migrations after the baseline.');
	const reference = baselineUrl(
		process.env.BASELINE_REFERENCE_DATABASE_URL,
		'BASELINE_REFERENCE_DATABASE_URL'
	);
	if (!['127.0.0.1', 'localhost'].includes(reference.hostname)) {
		throw new Error('The baseline reference database must be local.');
	}
	const refSql = postgres(reference.href, { max: 1 });
	try {
		const rows = await readLedger(refSql);
		if (rows.length !== 1 || appliedCount(rows, [baseline]) !== 1) {
			throw new Error('The reference database must have exactly the committed baseline applied.');
		}
	} finally {
		await refSql.end();
	}

	// Importing this snapshot makes pg_dump fail if it reaches a different database.
	const [{ snapshot }] = await tx`select pg_catalog.pg_export_snapshot() as snapshot`;
	const diff = spawnSync(
		'bash',
		[
			fileURLToPath(new URL('./db-schema-diff.sh', import.meta.url)),
			reference.href,
			target.href,
			snapshot
		],
		{ stdio: 'inherit' }
	);
	if (diff.status !== 0) throw new Error('Baseline schema comparison failed.');
	if (applied === 1) {
		console.log('[baseline] already recorded.');
	} else if (apply) {
		await createLedger(tx);
		await record(tx, baseline);
	} else {
		console.log('[baseline] dry run. Re-run with --apply to record the baseline.');
	}
}

async function main() {
	const [mode, flag, ...extra] = process.argv.slice(2);
	if (
		(mode !== undefined && mode !== '--baseline') ||
		(flag !== undefined && flag !== '--apply') ||
		extra.length
	) {
		throw new Error('Usage: pnpm db:migrate or pnpm db:baseline [--apply]');
	}
	// Match Drizzle Kit's local workflow while keeping baseline targets explicit.
	if (!mode && process.env.DATABASE_URL === undefined) loadEnv({ quiet: true });
	const url = process.env.DATABASE_URL;
	if (!url) throw new Error('DATABASE_URL is not set');
	const migrations = readMigrationFiles({ migrationsFolder: fileURLToPath(migrationDir) });
	if (
		!migrations.length ||
		migrations.some(
			({ folderMillis }, i) =>
				!Number.isSafeInteger(folderMillis) ||
				folderMillis <= (migrations[i - 1]?.folderMillis ?? 0)
		)
	) {
		throw new Error('The migration journal must contain strictly increasing positive timestamps.');
	}
	const baseline = migrations[0];
	const target = mode ? baselineUrl(url, 'DATABASE_URL') : null;
	if (target) {
		const { entries } = JSON.parse(
			readFileSync(new URL('meta/_journal.json', migrationDir), 'utf8')
		);
		if (entries[0]?.tag !== '0000_baseline')
			throw new Error('The first migration is not the baseline.');
		console.log(`[baseline] target: ${target.host}${target.pathname}`);
	}
	const sql = postgres(target?.href ?? url, { max: 1, onnotice: () => {} });
	try {
		const result = await sql.begin('isolation level read committed', async (tx) => {
			// Serialize baseline and migrate across deploys, including ledger creation.
			await tx`select pg_catalog.pg_advisory_xact_lock(5432, 3)`;
			// A migration waiting on a table lock queues every later read behind it. Give up
			// instead of freezing the live site behind one long-running transaction.
			await tx`set local lock_timeout = '5s'`;
			await tx`set local search_path = public`;
			const rows = await readLedger(tx);
			const applied = appliedCount(rows, migrations);
			if (target) {
				await baselineTarget(tx, applied, baseline, target, flag === '--apply');
				return flag === '--apply' && applied === 0;
			}
			if (rows.length && applied === 0) {
				throw new Error(
					'Legacy migration rows found without the reviewed baseline. Run the baseline preflight.'
				);
			}
			const pending = migrations.slice(applied);
			if (applied === 0) await createLedger(tx);
			for (const migration of pending) {
				for (const statement of migration.sql) {
					if (statement.trim()) await tx.unsafe(statement);
				}
				await record(tx, migration);
			}
			return pending.length;
		});
		if (!target) console.log(`[migrate] applied ${result} migration(s).`);
		else if (result)
			console.log(`[baseline] recorded ${baseline.hash} at ${baseline.folderMillis}.`);
	} finally {
		await sql.end();
	}
}

try {
	await main();
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
