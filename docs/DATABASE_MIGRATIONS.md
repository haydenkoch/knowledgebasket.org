# Database Migrations

Schema changes reach deployed databases only through committed SQL migrations in `drizzle/`.
Nothing diffs the live database against the schema code at deploy time.

## Rules

- `src/lib/server/db/schema/` is the source of truth for the schema code.
- `drizzle/` holds the reviewed SQL migrations generated from it. They are applied in order by
  `pnpm db:migrate` (`drizzle-kit migrate`). It runs all pending migrations in one transaction,
  so a failed migration rolls back completely.
- Railway runs `pnpm db:migrate` as the pre-deploy command (`railway.toml`). If it fails, the
  deploy stops and the previous release keeps serving traffic.
- `pnpm db:push` (`drizzle-kit push`) is for disposable local databases only.
  `drizzle.config.ts` refuses `push` unless `DATABASE_URL` points at `localhost`, `127.0.0.1`
  or `::1`. There is no `db:deploy` script any more.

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

## CI checks

The `checks` job in `.github/workflows/ci.yml`:

1. `pnpm db:check-migrations` runs `drizzle-kit generate` against a temporary copy of
   `drizzle/` and fails if the schema code has changes with no committed migration.
2. `pnpm db:migrate` builds the CI database from the committed migrations. Tests, seed and
   e2e then run against that database.
3. A second database is built with `drizzle-kit push` straight from the schema code, and
   `scripts/db-schema-diff.sh` compares the two with `pg_dump --schema-only`. This catches
   hand-edited migration SQL whose result differs from the schema code.

## The baseline

`drizzle/0000_baseline.sql` creates the full schema as of `main` at commit `90724c1`. It
replaced the old `0000`–`0009` chain, which could no longer be replayed on an empty database
(`0002` alters `organizations`, which no earlier step creates) and only had snapshots for three of its
ten steps.

Production and any other database built with the old `drizzle-kit push --force` deploy
already has this schema. Such a database must have the baseline recorded as applied before
the first `pnpm db:migrate`, or that migrate will fail on `CREATE TYPE ... already exists`
and roll back with no changes.

`pnpm db:baseline` records it:

```sh
pnpm db:baseline           # dry run: checks every baseline table and column exists, writes nothing
pnpm db:baseline --apply   # inserts one row into drizzle.__drizzle_migrations
```

It:

- creates `drizzle.__drizzle_migrations` if it does not exist (an empty or missing table is the
  expected state on a push-managed database). It keeps any older rows from the pre-squash chain;
  `drizzle-kit migrate` only compares against the newest `created_at`;
- refuses if the public schema is empty (run `pnpm db:migrate` instead) or if any baseline
  table or column is missing;
- does nothing if the baseline is already recorded, so it is safe to re-run;
- never changes the public schema.

The table and column check does not compare indexes, constraints, defaults or enum values.
Before baselining a real database, compare it with a database built from the migrations (see
the first-deploy plan in the KB-3 pull request), for example:

```sh
createdb kb_baseline_ref
DATABASE_URL=postgres://localhost/kb_baseline_ref pnpm db:migrate
scripts/db-schema-diff.sh postgres://localhost/kb_baseline_ref "$TARGET_DATABASE_URL"
```

`db-schema-diff.sh` only reads (`pg_dump --schema-only`).
