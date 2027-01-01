# Database Migrations

Schema changes reach deployed databases only through committed SQL migrations in `drizzle/`.
Nothing diffs the live database against the schema code at deploy time.

Production moved to Neon on 11 December 2026. Use the direct connection to the target Neon branch for migration work. The former PostgreSQL database is a historical rollback point and lacks subsequent writes.

## Rules

- `src/lib/server/db/schema/` is the source of truth for the schema code.
- `drizzle/` holds the reviewed SQL migrations generated from it. `pnpm db:migrate` reads
  the Drizzle journal and checks applied timestamps and hashes before running pending SQL.
  The SQL and ledger updates run in one transaction. Keep migration SQL transactional
  and leave transaction control to the runner.
- Apply `pnpm db:migrate` once before releasing the Workers. A failed migration blocks the release. Follow the [production runbook](PRODUCTION_RUNBOOK.md). Worker startup never migrates the database.
- `pnpm db:push` (`drizzle-kit push`) is for disposable local databases only.
  The package command uses the repository config, which requires a single loopback
  host and rejects URL parameters other than SSL options.

## Changing the schema

1. Edit the schema in `src/lib/server/db/schema/`.
2. Run `pnpm db:generate --name <short_change_name>`. It writes `drizzle/NNNN_<name>.sql` and a
   snapshot in `drizzle/meta/`. It does not connect to a database.
3. Read the SQL. Look for `DROP`, column type changes, `NOT NULL` on existing tables, and
   renames that drizzle-kit may have generated as drop plus add. Edit the SQL by hand when
   data must be preserved (backfills, two-step renames), but keep the end state equal to the
   schema code or CI will fail.
4. Apply it to your local database with `pnpm db:migrate` and test.
5. Commit the schema change, the `.sql` file and the `drizzle/meta/` changes together.

Never edit or delete a migration that has already been deployed. Add a new one.
After rebasing onto a branch that added migrations, regenerate any conflicting or out-of-order
migration. Journal timestamps must increase strictly in the order the migrations are applied.
Every entry's `when` in `drizzle/meta/_journal.json` must be greater than the entry before it,
starting with the baseline (`1796708514013`). Databases that were baselined ignore ledger rows
older than the baseline, so an earlier timestamp (for example, a migration generated on a branch
before the baseline existed, or on a machine with a wrong clock) would be skipped there.
`pnpm db:check-migrations` fails when this rule is broken.

## Data migrations

`0004_join_duplicate_labels` changes rows, not tables. The public filters showed one choice for each
stored spelling, so `tribal_gov` and `Tribal governments`, or `full_time` and `full-time`, appeared
twice and each found only part of the listings. It touches `jobs.job_type` and
`funding.eligibility_types`, keeps words it does not know, and does not move `updated_at`.
Links with a retired spelling go to the
new one. `funding.eligibility_type` (one line of text, not a filter) stays as written. There is no down
migration: the old spellings are only in the backup taken before the release.

Count what is stored before and after:

```sql
SELECT 'job type' AS field, job_type AS stored, count(*) FROM jobs GROUP BY job_type
UNION ALL
SELECT 'who can apply', entry, count(*) FROM funding, unnest(eligibility_types) AS entry GROUP BY entry
ORDER BY 1, 3 DESC;
```

Deploy both Workers right after it. Until then the old site finds nothing under a retired spelling,
and its editor (`Nonprofits`) and imports (`full_time`) can still save one. The new site finds and
counts such a listing under the current label, so nothing needs to run twice.

## CI checks

The `database` job in `.github/workflows/ci.yml`:

1. `pnpm db:check-migrations` checks that journal timestamps increase strictly, then runs
   `drizzle-kit generate` against a temporary copy of
   `drizzle/` and fails if the schema code has changes with no committed migration.
2. `pnpm db:migrate` builds the CI database from the committed migrations. The seed
   then runs against it. The `test` and `e2e` jobs each migrate and seed their own
   database the same way.
3. A second database is built with `drizzle-kit push` straight from the schema code, and
   `scripts/db-schema-diff.sh` compares the two with `pg_dump --schema-only`. This catches
   hand-edited migration SQL whose result differs from the schema code.

## The baseline

`drizzle/0000_baseline.sql` creates the full schema as of `main` at commit `90724c1`. It
replaced the old `0000`–`0009` chain, which could no longer be replayed on an empty database
(`0002` alters `organizations`, which no earlier step creates) and only had snapshots for three of its
ten steps.

The following is the one-time KB-3 procedure for a database previously built by schema push.
Skip it for an already baselined database. An empty database can run `pnpm db:migrate` directly.

Use a disposable local Postgres database with the same major version as the target where possible.
Create an empty database using your local server's credentials. For example, for a local
server with the same settings as CI, set `BASELINE_REFERENCE_DATABASE_URL` to
`postgres://kb:kbdev@127.0.0.1:5432/kb_baseline_ref` and create it on the same server with
`PGPASSWORD=kbdev createdb -h 127.0.0.1 -p 5432 -U kb kb_baseline_ref`. From the KB-3
cutover checkout, which contains only the baseline migration, run:

```sh
export BASELINE_REFERENCE_DATABASE_URL
DATABASE_URL="$BASELINE_REFERENCE_DATABASE_URL" pnpm db:migrate
DATABASE_URL="$TARGET_DATABASE_URL" pnpm db:baseline
DATABASE_URL="$TARGET_DATABASE_URL" pnpm db:baseline --apply
```

Use the same explicit target URL for both commands and keep deploys and manual DDL paused
between the backup, comparison and first deploy. The dry run writes nothing. Both commands
use `pg_dump --schema-only` to compare the target's `public` schema with the migrated
reference. Use a `pg_dump` client at least as new as both servers. Review roles,
ownership and grants separately.

If either command reports a schema or ledger mismatch, stop and investigate before proceeding.
On a match, `--apply` records the baseline hash and timestamp in `drizzle.__drizzle_migrations`
and preserves older migration rows. Repeating it with the same schema and baseline
record writes nothing. The next deploy should report `[migrate] applied 0 migration(s).`
