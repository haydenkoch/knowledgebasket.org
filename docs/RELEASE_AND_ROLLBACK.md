# Release and Rollback

How production is deployed and rolled back as of 11 December 2026.

## Production layout

- **Database:** Neon Postgres. The web service reads the pooled Neon connection string from
  `DATABASE_URL`. Neon has been primary since 11 December 2026.
- **Railway:** hosts the web service, Meilisearch and MinIO.
- **Railway Postgres:** the pre-cutover database, kept untouched as the rollback target only.
  It has none of the writes made since cutover. Never migrate, seed or write to it.
- **Deploy config:** [`railway.toml`](../railway.toml) builds with `pnpm build`, runs
  `pnpm db:migrate` as the pre-deploy command, starts `pnpm start:app` and health-checks
  `GET /api/health`. A failed migration stops the deploy.
- **Schema changes** reach Neon only through committed migrations and the pre-deploy step
  ([migration guide](DATABASE_MIGRATIONS.md)). `pnpm db:push` (`drizzle-kit push`) is for
  disposable local databases and refuses non-local hosts.

## Releasing

Railway auto-deploys are skipped while Dependabot security-update runs fail on `main`
(KB-17). Until that is fixed, every release is deployed by hand:

1. Merge the PR to `main`.
2. Wait for the `checks` job of the CI workflow to pass on that `main` commit. Do not
   deploy a commit whose checks failed or are still running.
3. In Railway, deploy that commit to the web service.
4. Read the deploy logs. The pre-deploy step should print `[migrate] applied N migration(s).`
   with the number of new migrations in the release (usually 0).
5. Verify the release (below).

When KB-17 is fixed and auto-deploys resume, steps 3 and 4 happen on their own; keep step 5.

## Verifying a release

Railway's health check passes on any HTTP 200, and `/api/health` returns 200 even when
degraded. Check the body yourself:

1. `GET /api/health` returns `"status": "ok"`. If it reports `degraded`, look at
   `services.database`, `services.search`, `services.objectStorage`, `services.configuration`
   and `services.schema` to see which part failed.
2. These pages load with real content: `/`, `/events`, `/funding`, `/jobs`, `/red-pages`,
   `/toolbox` and `/search?q=` with a common term.
3. Signing in works, and `/admin` loads for an admin account.

If any check fails, roll back the app (below) unless the fix is quick and safe.

## Rolling back the app

Redeploy the previous successful deployment of the web service in Railway, then repeat the
verification. This does not undo migrations: Neon keeps any schema the failed release applied.
Migrations must stay backward compatible with the previous release for this to work, so
split destructive changes across two releases.

## Rolling back the database to Railway Postgres

Only for a Neon outage or data problem that cannot be fixed in place. Rolling back means
pointing the web service's `DATABASE_URL` back at Railway Postgres, which loses every write
made on Neon since cutover unless you carry it over first.

1. Pause writes: stop scheduled source-ops calls and avoid admin edits.
2. Take a `pg_dump` of Neon if it is reachable.
3. Decide how to reconcile writes since 11 December 2026 (new accounts, submissions, edits,
   source runs). Either copy them into Railway Postgres from the Neon dump or record that
   they will be lost. Get the owner's approval before continuing.
4. Set the web service's `DATABASE_URL` to the Railway Postgres connection string and
   redeploy. The pre-deploy `pnpm db:migrate` applies any migrations added since cutover.
5. Rebuild search from the restored data with `POST /api/reindex`.
6. Run the release verification above.

Moving back to Neon later needs the same reconciliation in the other direction.
