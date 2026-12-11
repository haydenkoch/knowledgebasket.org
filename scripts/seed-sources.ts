#!/usr/bin/env node
import 'dotenv/config';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { upsertSeedSources, type SeedSource } from '../src/lib/server/ingestion/seed-sources';

// Usage: pnpm tsx scripts/seed-sources.ts [path/to/seed.json ...]
// With no paths, reads the kb-data starter file when present, then the in-repo coil sources,
// so the researched coil entries win where both describe the same source.
const explicitPaths = process.argv.slice(2).map((path) => resolve(path));

const defaultPaths = [
	[
		join(process.cwd(), 'source-ops', 'data', 'seed-sources.json'),
		join(process.cwd(), '..', 'source-ops', 'data', 'seed-sources.json'),
		join(process.cwd(), '..', 'kb-data', 'source-ops', 'data', 'seed-sources.json'),
		join(process.cwd(), '..', '..', 'kb-data', 'source-ops', 'data', 'seed-sources.json')
	].find((path) => existsSync(path)),
	join(process.cwd(), 'source-ops', 'data', 'coil-sources.json')
].filter((path): path is string => Boolean(path) && existsSync(path as string));

const seedPaths = explicitPaths.length > 0 ? explicitPaths : defaultPaths;

if (!process.env.DATABASE_URL) {
	console.error('DATABASE_URL is not set. Set it in .env or the environment.');
	process.exit(1);
}

const missing = seedPaths.filter((path) => !existsSync(path));
if (seedPaths.length === 0 || missing.length > 0) {
	console.error(
		missing.length > 0
			? `Seed file not found:\n${missing.map((path) => `- ${path}`).join('\n')}`
			: 'No seed file found.'
	);
	process.exit(1);
}

const client = postgres(process.env.DATABASE_URL);
const db = drizzle(client);

async function run() {
	for (const path of seedPaths) {
		const seedData = JSON.parse(readFileSync(path, 'utf-8')) as SeedSource[];
		const count = await upsertSeedSources(db, seedData);
		console.log(`Upserted ${count} sources from ${path}.`);
	}
	console.log(
		'New sources start disabled. Existing sources keep their enabled state, trust, cadence and notes.'
	);
	await client.end();
}

run().catch(async (error) => {
	console.error(error);
	await client.end();
	process.exit(1);
});
