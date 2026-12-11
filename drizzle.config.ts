import { defineConfig } from 'drizzle-kit';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');

// `drizzle-kit push` diffs the live DB against the schema and can drop columns or tables.
// It is for disposable local databases only; deployed databases change via committed
// migrations (`pnpm db:generate` + `pnpm db:migrate`).
if (process.argv.includes('push')) {
	const raw = process.env.DATABASE_URL;
	const url = URL.parse(raw);
	// Validate the raw authority as well. The Postgres drivers interpret host lists and
	// connection query parameters differently from URL.hostname.
	const loopback =
		/^postgres(?:ql)?:\/\/(?:[^@/?#\\]*@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?]|$)/;
	if (
		!url ||
		!loopback.test(raw) ||
		url.hash ||
		[...url.searchParams.keys()].some((name) => name !== 'sslmode' && name !== 'ssl')
	) {
		throw new Error(
			'drizzle-kit push requires a single loopback PostgreSQL URL with no connection overrides. Use migrations for deployed databases.'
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
