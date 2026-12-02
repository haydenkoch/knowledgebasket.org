// Read-only export of the isolated local rehearsal database. No account credentials.
// Run with Node --env-file=.env --import tsx; stdout is a versioned import manifest.
import { createHash } from 'node:crypto';
import { getTableColumns, getTableName } from 'drizzle-orm';
import postgres from 'postgres';
import { events } from '../src/lib/server/db/schema/events.ts';
import { organizations } from '../src/lib/server/db/schema/organizations.ts';
import { venues } from '../src/lib/server/db/schema/venues.ts';
import { funding } from '../src/lib/server/db/schema/funding.ts';
import { jobs } from '../src/lib/server/db/schema/jobs.ts';
import { toolboxResources } from '../src/lib/server/db/schema/toolbox.ts';
import { redPagesBusinesses } from '../src/lib/server/db/schema/red-pages.ts';

const database = new URL(process.env.DATABASE_URL ?? '');
if (
	database.hostname !== '127.0.0.1' ||
	database.port !== '55432' ||
	database.pathname !== '/knowledgebasket'
) {
	throw new Error(
		'This exporter only reads the dedicated local rehearsal database. Restore a reviewed snapshot there first.'
	);
}
const tables = {
	organizations,
	venues,
	events,
	funding,
	jobs,
	toolbox: toolboxResources,
	redpages: redPagesBusinesses
};
const sql = postgres(process.env.DATABASE_URL, { max: 1 });
try {
	const records = await sql.begin('isolation level repeatable read read only', async (tx) => {
		const result = [];
		for (const [kind, table] of Object.entries(tables)) {
			const rows = await tx`select * from ${tx(getTableName(table))} order by id`;
			const fields = Object.entries(getTableColumns(table));
			for (const row of rows) {
				const data = Object.fromEntries(fields.map(([key, column]) => [key, row[column.name]]));
				// Directory publication must be reviewed because the legacy schema has no status.
				if (kind === 'organizations' || kind === 'venues') data.status = 'draft';
				result.push({ kind, data });
			}
		}
		return result;
	});
	const counts = Object.fromEntries(
		Object.keys(tables).map((kind) => [
			kind,
			records.filter((record) => record.kind === kind).length
		])
	);
	const sha256 = createHash('sha256').update(JSON.stringify(records)).digest('hex');
	console.log(
		JSON.stringify(
			{
				version: 1,
				source: 'local-rehearsal',
				exportedAt: new Date().toISOString(),
				counts,
				sha256,
				records
			},
			null,
			2
		)
	);
	console.error(
		`Exported ${records.length} content records. Organizations and venues remain draft until reviewed. This is not an account, media, taxonomy, list or ingestion export.`
	);
} finally {
	await sql.end();
}
