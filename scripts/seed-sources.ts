#!/usr/bin/env node
import 'dotenv/config';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { upsertSeedSources, type SeedSource } from '../src/lib/server/ingestion/seed-sources';
import { formatSeedSync, syncSeedSources } from '../src/lib/server/ingestion/seed-sync';

// Usage: pnpm tsx scripts/seed-sources.ts [--sync [--apply]] [path/to/seed.json ...]
// Without flags it only inserts missing sources. --sync lists how sources already in the
// database differ from the seed file; --sync --apply writes those changes.
// The first entry wins on a shared slug or URL. Prefer the researched coil sources.
const args = process.argv.slice(2);
const flags = args.filter((arg) => arg.startsWith('--'));
const sync = flags.includes('--sync');
const apply = flags.includes('--apply');
if (flags.some((flag) => flag !== '--sync' && flag !== '--apply') || (apply && !sync)) {
	console.error('Usage: seed-sources.ts [--sync [--apply]] [path/to/seed.json ...]');
	process.exit(1);
}
const explicitPaths = args.filter((arg) => !arg.startsWith('--')).map((path) => resolve(path));
const starter = resolve('../kb-data/source-ops/data/seed-sources.json');
const defaultPaths = [
	resolve('source-ops/data/coil-sources.json'),
	...(existsSync(starter) ? [starter] : [])
];
const seedPaths = explicitPaths.length > 0 ? explicitPaths : defaultPaths;

if (!process.env.DATABASE_URL) {
	console.error('DATABASE_URL is not set. Set it in .env or the environment.');
	process.exit(1);
}

const missing = seedPaths.filter((path) => !existsSync(path));
if (missing.length > 0) {
	console.error(`Seed file not found:\n${missing.map((path) => `- ${path}`).join('\n')}`);
	process.exit(1);
}

const client = postgres(process.env.DATABASE_URL);
const db = drizzle(client);

const readSeed = (path: string) => JSON.parse(readFileSync(path, 'utf-8')) as SeedSource[];

async function runSync() {
	const seed = seedPaths.flatMap(readSeed);
	const history = readSeed(resolve('source-ops/data/coil-sources.history.json'));
	const report = await db.transaction((tx) => syncSeedSources(tx, seed, history, { apply }), {
		accessMode: apply ? 'read write' : 'read only'
	});
	console.log(formatSeedSync(report, apply));
	await client.end();
}

async function run() {
	const count = await db.transaction(async (tx) => {
		let inserted = 0;
		for (const path of seedPaths) {
			inserted += await upsertSeedSources(tx, readSeed(path));
		}
		return inserted;
	});
	console.log(
		`Inserted ${count} disabled sources requiring review. Existing sources are unchanged.`
	);
	await client.end();
}

(sync ? runSync() : run()).catch(async (error) => {
	// A database error can quote the connection or the settings being written.
	const cause = error?.cause ?? error;
	console.error(sync ? `Sync failed, no changes were saved: ${cause?.code ?? cause}` : error);
	await client.end();
	process.exit(1);
});
