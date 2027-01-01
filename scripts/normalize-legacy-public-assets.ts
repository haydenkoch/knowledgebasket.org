#!/usr/bin/env node

import 'dotenv/config';
import { readFile, rename, writeFile } from 'node:fs/promises';
import postgres from 'postgres';
import {
	applyWithJournal,
	buildGuardedSettingUpdate,
	buildGuardedUpdate,
	JSON_SETTING_KEYS,
	planRevert,
	REWRITE_TABLES,
	rewriteEmbeddedLegacyUrls,
	SETTINGS_TABLE,
	URL_SETTING_KEYS,
	type ChangeRecord,
	type ColumnUpdate,
	type FieldConfig,
	type JournalStatus,
	type Statement,
	type TableConfig
} from './lib/legacy-asset-rewrite';
import {
	normalizePublicAssetBaseUrl,
	parseLegacyAssetHosts,
	rewriteLegacyLocalObjectStorageUrl,
	rewriteLegacyLocalObjectStorageUrlsInValue
} from '../src/lib/config/public-assets-core';

const { DATABASE_URL, PUBLIC_ASSET_BASE_URL, LEGACY_ASSET_HOSTS } = process.env;

if (!DATABASE_URL) {
	console.error('DATABASE_URL is not set.');
	process.exit(1);
}

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');

function flagValues(name: string): string[] {
	return args.flatMap((arg, index) => {
		if (arg.startsWith(`${name}=`)) return [arg.slice(name.length + 1)];
		if (arg === name && args[index + 1]) return [args[index + 1]];
		return [];
	});
}

// Public hosts of the retired object store, e.g. `--legacy-host=bucket.up.railway.app`.
// Only named hosts (plus local network hosts) are rewritten; other URLs stay as they are.
const legacyHosts = parseLegacyAssetHosts(
	[LEGACY_ASSET_HOSTS ?? '', ...flagValues('--legacy-host')].join(',')
);
// Saves every change as JSON (`before` and `after`) so the rewrite can be reversed: the whole
// plan before the first write, then what was applied. Required unless --dry-run.
const saveChangesPath = flagValues('--save-changes').at(-1);
// Applies a saved change list in reverse.
const revertPath = flagValues('--revert').at(-1);

if (!revertPath && !PUBLIC_ASSET_BASE_URL) {
	console.error('PUBLIC_ASSET_BASE_URL is not set.');
	process.exit(1);
}

const baseUrl = revertPath ? '' : normalizePublicAssetBaseUrl(PUBLIC_ASSET_BASE_URL ?? '');
const rewriteOptions = { baseUrl, legacyHosts };
const sql = postgres(DATABASE_URL);

// Rows edited by someone else between our read and our write; they are left alone.
const skipped: ChangeRecord[] = [];

type Step = { changes: ChangeRecord[]; statement: Statement; values: number };

function describeChange(verb: string, change: ChangeRecord) {
	console.log(
		`${verb} ${change.table} ${String(change.id)} ${change.column}: ${JSON.stringify(change.before)} -> ${JSON.stringify(change.after)}`
	);
}

/** Runs a guarded update; returns false (and logs the skip) when the row changed meanwhile. */
async function applyGuarded(step: Step): Promise<boolean> {
	const result = await sql.unsafe(step.statement.text, step.statement.params as never[]);
	if (result.count > 0) {
		for (const change of step.changes) describeChange('update', change);
		return true;
	}
	skipped.push(...step.changes);
	for (const change of step.changes) describeChange('skipped (changed while running)', change);
	return false;
}

function rewriteTextValue(value: unknown): { value: unknown; changes: number } {
	if (typeof value !== 'string') return { value, changes: 0 };
	const rewritten = rewriteLegacyLocalObjectStorageUrl(value, rewriteOptions);
	return {
		value: rewritten ?? value,
		changes: rewritten && rewritten !== value ? 1 : 0
	};
}

/**
 * Writes the change file, readable by the owner only. The first save refuses to replace an
 * existing file, so an earlier run's rollback plan is never lost; later saves replace it whole.
 */
async function saveJournal(
	status: JournalStatus,
	changes: ChangeRecord[],
	skippedChanges: ChangeRecord[] = []
) {
	if (!saveChangesPath) return;
	const body = `${JSON.stringify({ status, changes, skipped: skippedChanges }, null, 2)}\n`;
	if (status === 'applied') {
		const temporary = `${saveChangesPath}.tmp`;
		await writeFile(temporary, body, { mode: 0o600 });
		await rename(temporary, saveChangesPath);
	} else {
		await writeFile(saveChangesPath, body, { mode: 0o600, flag: 'wx' });
	}
	console.log(`Saved ${changes.length} ${status} changes to ${saveChangesPath}.`);
}

function rewriteField(field: FieldConfig, value: unknown) {
	if (field.kind === 'jsonb')
		return rewriteLegacyLocalObjectStorageUrlsInValue(value, rewriteOptions);
	if (field.kind === 'rich') return rewriteEmbeddedLegacyUrls(value, rewriteOptions);
	return rewriteTextValue(value);
}

/** Reads a table and plans one guarded update per row that has something on an old host. */
async function planTable(config: TableConfig) {
	const selectColumns = ['id', ...config.fields.map((field) => field.column)]
		.map((column) => `"${column}"`)
		.join(', ');
	const rows = await sql.unsafe(`select ${selectColumns} from "${config.table}" order by id`);
	const steps: Step[] = [];

	for (const row of rows) {
		const updates: ColumnUpdate[] = [];
		let values = 0;
		for (const field of config.fields) {
			const result = rewriteField(field, row[field.column]);
			if (result.changes === 0) continue;
			updates.push({ ...field, before: row[field.column], after: result.value });
			values += result.changes;
		}
		if (updates.length === 0) continue;
		steps.push({
			changes: updates.map((update) => ({
				table: config.table,
				id: row.id,
				column: update.column,
				before: update.before,
				after: update.after
			})),
			statement: buildGuardedUpdate(config, row.id, updates),
			values
		});
	}
	return { rowsScanned: rows.length, steps };
}

async function planSettings() {
	const keys = [...JSON_SETTING_KEYS, ...URL_SETTING_KEYS];
	const rows = await sql.unsafe(
		`select key, value from site_settings where key = any($1::text[]) order by key`,
		[keys]
	);
	const steps: Step[] = [];

	for (const row of rows) {
		let after: string;
		let values: number;
		if (URL_SETTING_KEYS.includes(row.key)) {
			const result = rewriteTextValue(row.value);
			after = String(result.value);
			values = result.changes;
		} else {
			let parsed: unknown;
			try {
				parsed = JSON.parse(row.value);
			} catch (error) {
				console.warn(
					`Skipping ${row.key}: invalid JSON (${error instanceof Error ? error.message : error})`
				);
				continue;
			}
			const result = rewriteLegacyLocalObjectStorageUrlsInValue(parsed, rewriteOptions);
			after = JSON.stringify(result.value);
			values = result.changes;
		}
		if (values === 0) continue;
		steps.push({
			changes: [{ table: SETTINGS_TABLE, id: row.key, column: 'value', before: row.value, after }],
			statement: buildGuardedSettingUpdate(row.key, row.value, after),
			values
		});
	}
	return { settingsScanned: rows.length, steps };
}

async function revert(path: string) {
	const saved = JSON.parse(await readFile(path, 'utf8'));
	const steps = planRevert(saved);
	console.log(
		`Reverting ${steps.length} saved changes from ${path}${dryRun ? ' (dry run, nothing is written)' : ''}.`
	);
	if (saved?.status === 'planned') {
		console.log(
			'This file is the plan saved before writing, from a run that did not finish: entries it never applied are skipped below, which is expected.'
		);
	}
	let reverted = 0;
	for (const { change, statement } of steps) {
		const inverse = { ...change, before: change.after, after: change.before };
		if (dryRun) {
			describeChange('would update', inverse);
			reverted += 1;
		} else if (await applyGuarded({ changes: [inverse], statement, values: 1 })) {
			reverted += 1;
		}
	}
	return { savedChanges: steps.length, reverted, skipped: skipped.length };
}

function finish() {
	if (!skipped.length) return;
	console.error(
		`${skipped.length} values were changed by someone else while this ran and were left alone. Rerun to pick them up; a rerun changes only what is still on an old host.`
	);
	process.exitCode = 1;
}

async function main() {
	if (revertPath) {
		console.log(JSON.stringify(await revert(revertPath), null, 2));
		finish();
		await sql.end();
		return;
	}
	if (!dryRun && !saveChangesPath) {
		console.error(
			'--save-changes <file> is required when writing: the rollback plan is saved there before the first change.'
		);
		process.exitCode = 1;
		await sql.end();
		return;
	}

	console.log(
		`Rewriting legacy object-storage URLs (local hosts${legacyHosts.length ? `, ${legacyHosts.join(', ')}` : ''}) to ${baseUrl}${dryRun ? ' (dry run, nothing is written)' : ''}.`
	);

	const tables = await Promise.all(
		REWRITE_TABLES.map(async (config) => ({ config, ...(await planTable(config)) }))
	);
	const settings = await planSettings();
	const steps = [...tables.flatMap((table) => table.steps), ...settings.steps];

	let applied = new Set<Step>(steps);
	if (dryRun) {
		for (const step of steps)
			for (const change of step.changes) describeChange('would update', change);
		await saveJournal(
			'dry-run',
			steps.flatMap((step) => step.changes)
		);
	} else {
		applied = new Set((await applyWithJournal(steps, saveJournal, applyGuarded)).applied);
	}

	const summary = (planned: Step[]) => {
		const done = planned.filter((step) => applied.has(step));
		return {
			updated: done.length,
			skipped: planned.length - done.length,
			valuesChanged: done.reduce((sum, step) => sum + step.values, 0)
		};
	};
	console.log(
		JSON.stringify(
			{
				tables: Object.fromEntries(
					tables.map((table) => [
						table.config.table,
						{ rowsScanned: table.rowsScanned, ...summary(table.steps) }
					])
				),
				settings: { settingsScanned: settings.settingsScanned, ...summary(settings.steps) }
			},
			null,
			2
		)
	);
	finish();
	await sql.end();
}

main().catch(async (error) => {
	console.error(error);
	if (saveChangesPath && !dryRun) {
		console.error(
			`If anything was written, ${saveChangesPath} lists it: revert with --revert ${saveChangesPath}.`
		);
	}
	await sql.end({ timeout: 0 }).catch(() => undefined);
	process.exit(1);
});
