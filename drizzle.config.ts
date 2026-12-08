import { defineConfig } from 'drizzle-kit';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');

// `drizzle-kit push` diffs the live DB against the schema and can drop columns or tables.
// It is for disposable local databases only; deployed databases change via committed
// migrations (`pnpm db:generate` + `pnpm db:migrate`).
if (process.argv.includes('push')) {
	const host = new URL(process.env.DATABASE_URL).hostname;
	if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
		throw new Error(
			`drizzle-kit push is only allowed against a local database (got host "${host}"). Use migrations.`
		);
	}
}

const isDeployEnvironment =
	process.env.CI === 'true' ||
	Boolean(process.env.RAILWAY_ENVIRONMENT_NAME) ||
	Boolean(process.env.RAILWAY_SERVICE_NAME);

export default defineConfig({
	schema: './src/lib/server/db/schema/index.ts',
	dialect: 'postgresql',
	dbCredentials: { url: process.env.DATABASE_URL },
	verbose: !isDeployEnvironment,
	strict: true
});
