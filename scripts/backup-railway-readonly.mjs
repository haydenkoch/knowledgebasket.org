// Run only with owner approval. Reads this project's production database; never restores it.
// The destination must be an existing private directory outside the checkout, containing
// root.crt and server.crt downloaded through Railway's authenticated volume file API.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { createReadStream } from 'node:fs';
import { access, chmod, lstat, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { checkServerIdentity } from 'node:tls';
import postgres from 'postgres';

process.umask(0o077);
assert.equal(process.argv[2], '--authorized-production-readonly');
const destination = await realpath(process.argv[3] ?? '');
const checkout = await realpath(process.cwd());
assert.ok(!destination.startsWith(checkout + '/') && destination !== checkout);
const directory = await lstat(destination);
assert.ok(
	directory.isDirectory() && (directory.mode & 0o077) === 0,
	'Use a mode 0700 backup directory.'
);
const archive = path.join(destination, 'production.pgdump');
const partial = archive + '.partial';
for (const file of [archive, partial, path.join(destination, 'database-manifest.json')]) {
	await access(file).then(
		() => {
			throw new Error('Backup destination already exists.');
		},
		(error) => {
			if (error.code !== 'ENOENT') throw error;
		}
	);
}
const project = '89dce298-2706-4741-a1d5-31b93adc8e5b';
const service = '6839af5c-88c1-40c5-bb00-28609cb09caf';
let variables;
try {
	variables = JSON.parse(
		execFileSync(
			'railway',
			['variable', 'list', '-p', project, '-e', 'production', '-s', service, '--json'],
			{
				encoding: 'utf8',
				stdio: ['ignore', 'pipe', 'pipe'],
				timeout: 25000
			}
		)
	);
} catch {
	throw new Error('Could not retrieve Railway database configuration. Raw output suppressed.');
}
const url = new URL(variables.DATABASE_PUBLIC_URL);
assert.equal(url.hostname, 'junction.proxy.rlwy.net');
assert.equal(url.port, '21129');
assert.equal(url.pathname, '/railway');
const ca = await readFile(path.join(destination, 'root.crt'));
const certificate = new X509Certificate(await readFile(path.join(destination, 'server.crt')));
assert.ok(certificate.checkHost('localhost'), 'Unexpected database certificate identity.');
const sql = postgres(url.href, {
	max: 1,
	connect_timeout: 10,
	ssl: {
		ca,
		servername: 'localhost',
		rejectUnauthorized: true,
		checkServerIdentity: (_, peer) =>
			peer.fingerprint256 === certificate.fingerprint256
				? checkServerIdentity('localhost', peer)
				: new Error('Pinned certificate mismatch')
	},
	connection: {
		application_name: 'knowledgebasket-readonly-backup',
		default_transaction_read_only: 'on',
		statement_timeout: 15000
	}
});
let inventory;
try {
	inventory = await sql.begin('isolation level repeatable read read only', async (tx) => {
		const [state] =
			await tx`select current_setting('server_version') as version, current_setting('transaction_read_only') as read_only`;
		assert.equal(state.read_only, 'on');
		const tables =
			await tx`select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by table_name`;
		const counts = {};
		for (const { table_name: table } of tables) {
			const [row] = await tx`select count(*)::text as count from ${tx('public')}.${tx(table)}`;
			counts[table] = row.count;
		}
		return { ...state, counts };
	});
} catch (error) {
	throw new Error(
		`Read-only inventory failed (${error.code ?? error.name}); raw output suppressed.`
	);
} finally {
	await sql.end({ timeout: 2 });
}

const { address } = await lookup(url.hostname, { family: 4 });
// libpq verifies the service certificate's localhost SAN against its private CA.
// hostaddr directs TCP to Railway's public proxy without weakening TLS verification.
const dumpEnv = {
	...process.env,
	PGHOST: 'localhost',
	PGHOSTADDR: address,
	PGPORT: url.port,
	PGUSER: decodeURIComponent(url.username),
	PGPASSWORD: decodeURIComponent(url.password),
	PGDATABASE: 'railway',
	PGSSLMODE: 'verify-full',
	PGSSLROOTCERT: path.join(destination, 'root.crt'),
	PGCONNECT_TIMEOUT: '10',
	PGAPPNAME: 'knowledgebasket-readonly-backup',
	PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=60000 -c lock_timeout=5000'
};
await new Promise((resolve, reject) => {
	const child = spawn(
		'pg_dump',
		[
			'--format=custom',
			'--no-owner',
			'--no-acl',
			'--no-password',
			'--lock-wait-timeout=5000',
			'--file',
			partial
		],
		{
			env: dumpEnv,
			stdio: ['ignore', 'ignore', 'pipe'],
			timeout: 180000
		}
	);
	// Never relay connection strings or raw production errors into agent output.
	child.stderr.resume();
	child.once('error', () => reject(new Error('pg_dump could not start.')));
	child.once('exit', (code) =>
		code === 0
			? resolve()
			: reject(new Error(`pg_dump failed with code ${code}; partial file retained for diagnosis.`))
	);
});
await chmod(partial, 0o600);
const header = await readFile(partial);
assert.equal(header.subarray(0, 5).toString(), 'PGDMP', 'Invalid PostgreSQL archive header.');
try {
	execFileSync('pg_restore', ['--list', partial], {
		stdio: ['ignore', 'pipe', 'pipe'],
		timeout: 15000
	});
} catch {
	throw new Error('Archive directory validation failed. Partial backup retained.');
}
await rename(partial, archive);
const hash = createHash('sha256');
for await (const chunk of createReadStream(archive)) hash.update(chunk);
const manifest = {
	createdAt: new Date().toISOString(),
	project,
	service,
	environment: 'production',
	archive: 'production.pgdump',
	bytes: header.length,
	sha256: hash.digest('hex'),
	tls: {
		mode: 'verify-full',
		certificateSource: 'Railway authenticated volume API',
		serverFingerprint: certificate.fingerprint256
	},
	inventory,
	inventoryTiming:
		'Read-only snapshot immediately before pg_dump; live writes may change counts between snapshots.',
	verification: 'Archive header and pg_restore --list passed. Restore has not been rehearsed.',
	privacy:
		'Contains private account records and password hashes. Keep outside Git; do not upload or share.'
};
await writeFile(
	path.join(destination, 'database-manifest.json'),
	JSON.stringify(manifest, null, 2) + '\n',
	{ mode: 0o600, flag: 'wx' }
);
console.log(
	JSON.stringify({
		archive,
		bytes: manifest.bytes,
		sha256: manifest.sha256,
		tableCount: Object.keys(inventory.counts).length,
		verification: manifest.verification
	})
);
