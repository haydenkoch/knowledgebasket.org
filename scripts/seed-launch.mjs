#!/usr/bin/env node
import 'dotenv/config';
import { spawnSync } from 'node:child_process';

const cwd = process.cwd();

function runStep(label, command, args) {
	console.log(`\n== ${label} ==`);
	const result = spawnSync(command, args, {
		stdio: 'inherit',
		cwd,
		env: process.env
	});

	if (result.status === 0) return;
	process.exit(result.status ?? 1);
}

runStep('Seed events', process.execPath, ['scripts/seed-events.js']);
runStep('Seed non-event coils', process.execPath, ['scripts/seed-coils.js']);

// The coil sources live in this repo, so the registry seed always runs. It
// also picks up the shared kb-data seed file when that is checked out nearby.
runStep('Seed source registry', 'pnpm', ['exec', 'tsx', 'scripts/seed-sources.ts']);

console.log('Launch seed complete.');
