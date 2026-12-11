#!/usr/bin/env node
import 'dotenv/config';
import { spawnSync } from 'node:child_process';

const cwd = process.cwd();

function runStep(label, command, args, { optional = false } = {}) {
	console.log(`\n== ${label} ==`);
	const result = spawnSync(command, args, {
		stdio: 'inherit',
		cwd,
		env: process.env
	});

	if (result.status === 0) return;
	if (optional) {
		console.warn(`${label} skipped.`);
		return;
	}

	process.exit(result.status ?? 1);
}

runStep('Seed events', process.execPath, ['scripts/seed-events.js']);
runStep('Seed non-event coils', process.execPath, ['scripts/seed-coils.js']);

// The coil sources live in this repo, so the registry seed always runs. It
// also picks up the shared kb-data seed file when that is checked out nearby.
runStep('Seed source registry', 'pnpm', ['exec', 'tsx', 'scripts/seed-sources.ts']);

console.log(
	'\nLaunch seed complete. Reindex search with `POST /api/reindex` or `/admin/settings/search` if Meilisearch is enabled.'
);
