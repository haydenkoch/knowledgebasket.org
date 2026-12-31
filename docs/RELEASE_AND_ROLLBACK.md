# Release and Rollback

How to release, check and roll back production. Last checked against the repository, GitHub and
Railway's public documentation on 31 December 2026. Items marked **Unverified** still need
someone with Railway or Neon access to confirm them.

## Production layout

- **Database:** Neon Postgres, primary since 11 December 2026. The web service connects with
  `DATABASE_URL`.
- **Railway:** hosts the web service, Meilisearch and MinIO.
- **Railway Postgres:** the pre-cutover database, reserved for the database rollback below. Do not
  assume it holds any write made since cutover. Outside that rollback, never migrate, seed or
  write to it.
- **Schema changes** reach Neon only through committed migrations, which run before each deploy
  ([migration guide](DATABASE_MIGRATIONS.md)).
- **Build, pre-deploy, start and health-check settings:** see the
  [production runbook](PRODUCTION_RUNBOOK.md#railway-baseline). Railway stops reading `railway.toml` on
  1 January 2027 ([Railway reference](https://docs.railway.com/config-as-code/reference)).
  **Unverified:** whether the web service has its own copy of those settings. Confirm this, above
  all the pre-deploy `pnpm db:migrate`, before the first release after that date.

## Releasing

A push to `main` deploys production. Railway waits for every GitHub Actions workflow run on the
commit, then deploys, or skips the deployment as soon as one fails
([Railway autodeploys](https://docs.railway.com/deployments/github-autodeploys)).

1. Merge the PR to `main`, following the merging rules in [AGENTS.md](../AGENTS.md#merging).
   The required `checks` status passes only when every other CI job succeeds.
2. Confirm that the commit went live (next section).
3. Read the deploy log in Railway. The pre-deploy step prints
   `[migrate] applied N migration(s).`, where N is the number of new migrations (usually 0). If
   that line is missing, migrations did not run: check the service's pre-deploy command.
4. Verify the release (below).

## Did the push go live?

Passing CI does not prove it. Read the Railway status on the commit:

```sh
gh api repos/haydenkoch/knowledgebasket.org/commits/<full-sha>/status \
  --jq '.statuses[] | "\(.state): \(.description)"'
```

| Output                                      | Meaning                                                    |
| ------------------------------------------- | ---------------------------------------------------------- |
| `success: Success - knowledgebasket.org`    | Deployed.                                                  |
| `pending: Railway is deploying the service` | Still deploying.                                           |
| `failure: Skipped - CI check suite failed`  | Not deployed. The previous release is still serving.       |
| Nothing                                     | No result yet. Railway may still be waiting for workflows. |

For any other failure, read the deploy log in Railway.

### When a deployment was skipped

Railway counts every workflow run on the commit, not only CI. On 25 December 2026 it skipped four
commits in a row (#57 to #60) whose CI and CodeQL runs passed. Each had failed Dependabot update
runs, and each skip was recorded within three seconds of the first of those failures.

1. List the runs on the commit:

   ```sh
   gh run list --commit <full-sha> --limit 50 --json workflowName,name,conclusion
   ```

2. If `CI` or `CodeQL` failed, do not deploy. Fix it in a new PR.
3. If both passed and only other runs failed, such as `Dependabot Updates`, choose one:
   - **It can wait:** the next push to `main` that deploys includes the skipped commits. #57 to #60
     went live this way with #68.
   - **It cannot wait:** with the owner's approval, open the Railway command palette (`Cmd+K`) on
     the web service and select **Deploy Latest Commit**. This deploys the newest commit on the
     branch, so first check that `CI` and `CodeQL` passed on that one.
4. Confirm the commit status again and verify the release. A release that follows skipped commits
   ships all of their changes and migrations too.

## Verifying a release

A passing Railway health check is not enough: `/api/health` returns HTTP 200 even when degraded.
Check the body yourself:

1. `GET /api/health` returns `"status": "ok"`. If it reports `degraded`, look at
   `services.database`, `services.search`, `services.objectStorage`, `services.configuration`
   and `services.schema` to see which part failed.
2. These pages load with real content: `/`, `/events`, `/funding`, `/jobs`, `/red-pages`,
   `/toolbox` and `/search?q=` with a common term.
3. Signing in works, and `/admin` loads for an admin account.

If any check fails, roll back the app (below) unless the fix is quick and safe.

## Rolling back the app

Find the last good release: the newest earlier commit whose Railway status is `success`. Then list
the migrations added since:

```sh
git diff --name-only <last-good-sha> <failed-sha> -- drizzle/
```

Use this list rather than the deploy log alone. The log prints `applied 0` when a release that
already applied its migrations is deployed again.

- **No files listed:** redeploy the last good deployment of the web service in Railway, then
  repeat the verification.
- **Files listed, and the release's migrations were applied:** do not redeploy an older build. Its
  pre-deploy `pnpm db:migrate` stops with `Migration ledger differs from committed history`,
  because Neon's ledger now holds migrations that build does not know. Roll forward instead: on a
  branch from `main`, revert the app changes but keep the new files in `drizzle/` and the matching
  schema code in `src/lib/server/db/schema/`. Merge it once `checks` pass, confirm it went live,
  and verify. To undo the schema itself, add a new migration; never delete an applied one.
- **The migration itself failed:** all pending migrations run in one transaction, so none were
  applied and the deployment stopped. Fix the migration in a new PR.

Never use Railway's **Rollback** on a deployment from before the Neon cutover. Rollback also
restores that deployment's variables
([Railway deployment actions](https://docs.railway.com/deployments/deployment-actions)), so it could
point `DATABASE_URL` back at Railway Postgres.

Keep migrations backward compatible with the previous release so a roll-forward like this
works. Split destructive changes across two releases.

## Rolling back the database to Railway Postgres

Only for a Neon outage or data problem that cannot be fixed in Neon. Look at Neon's own restore
options first. **Unverified:** which restore window this project has.

Rolling back means pointing the web service's `DATABASE_URL` back at Railway Postgres, which loses
every write made on Neon since cutover unless you carry it over first. Get the owner's approval
before starting.

1. Stop the web service in Railway and keep it stopped until step 5. The app has no
   maintenance or read-only mode, and signed-in users and new sign-ups write to the database,
   so stopping the service is the only way to block writes. Scheduled source-ops calls go
   through the web service, so they stop too. Merge nothing to `main` until step 5, because a push
   can start the service again. Wait for in-flight requests to drain.
2. Take a `pg_dump` of Neon if it is reachable. The web service can no longer write to Neon; make
   sure nobody runs scripts against it either.
3. Decide how to reconcile writes since 11 December 2026 (new accounts, submissions, edits,
   source runs). Either copy them into Railway Postgres from the Neon dump or record that
   they will be lost. Get the owner's approval before continuing.
4. Set the web service's `DATABASE_URL` to the Railway Postgres connection string.
5. Start the web service again by deploying the latest `main` commit. The pre-deploy
   `pnpm db:migrate` applies any migrations that database is missing. **Unverified:** whether
   Railway Postgres has the baseline recorded. If the step fails, stop and read
   [the baseline](DATABASE_MIGRATIONS.md#the-baseline).
6. Rebuild search from the restored data with `POST /api/reindex`.
7. Run the release verification above.

Moving back to Neon later needs the same reconciliation in the other direction.
