#!/usr/bin/env node
import 'dotenv/config';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { upsertSeedSources, type SeedSource } from '../src/lib/server/ingestion/seed-sources';

// Usage: pnpm tsx scripts/seed-sources.ts [path/to/seed.json ...]
// The first entry wins on a shared slug or URL. Prefer the researched coil sources.
const explicitPaths = process.argv.slice(2).map((path) => resolve(path));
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

async function run() {
	const count = await db.transaction(async (tx) => {
		let inserted = 0;
		for (const path of seedPaths) {
			const seedData = JSON.parse(readFileSync(path, 'utf-8')) as SeedSource[];
			inserted += await upsertSeedSources(tx, seedData);
		}
		return inserted;
	});
	console.log(
		`Inserted ${count} disabled sources requiring review. Existing sources are unchanged.`
	);
	await client.end();
}

run().catch(async (error) => {
	console.error(error);
	await client.end();
	process.exit(1);
});
