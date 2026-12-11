# Production Runbook

This runbook is the current operational baseline for launching and maintaining Knowledge Basket.

## Environment baseline

- Required core services:
  - Postgres
  - SvelteKit app
- Pre-launch services:
  - Meilisearch
  - MinIO or another S3-compatible object store
- Optional but recommended:
  - `ERROR_WEBHOOK_URL` for forwarding structured server errors
  - `LOG_LEVEL` to tune structured stdout logging (`debug`, `info`, `warn`, `error`)

## Railway baseline

- `railway.toml` is the deployment source of truth for the web service:
  - build: `pnpm build`
  - pre-deploy: `pnpm db:migrate`
  - start: `pnpm start:app`
  - healthcheck: `GET /api/health`
- Generate a Railway public domain before first launch.
- Set `ORIGIN` explicitly once the final public URL is known.
- If `ORIGIN` is temporarily omitted, the app can fall back to `RAILWAY_PUBLIC_DOMAIN`, but treat that as a bootstrap convenience rather than the steady-state production setting.

## Health checks

- App/system health:
  - `GET /api/health`
  - Returns DB availability, search readiness, object-storage health, and source-ops queue counts
- Search status:
  - `/admin/settings/search`
  - `POST /api/reindex`
- Source ingestion status:
  - `/admin/sources/health`
  - `POST /api/source-ops/run-due`

## Seed and bootstrapping

- Full launch seed:
  - `pnpm db:seed`
- Events-only seed:
  - `pnpm db:seed:events`
- Non-event launch coils:
  - `pnpm db:seed:coils`
- Source registry seed:
  - `pnpm db:seed:sources`

After seeding published content:

1. Run `POST /api/reindex` or use `/admin/settings/search`.
2. Verify `GET /api/health` reports search as `ready` when Meilisearch is enabled.
3. Spot-check `/search`, `/events`, `/funding`, `/red-pages`, `/jobs`, and `/toolbox`.

## Migration parity

- Railway's pre-deploy `pnpm db:migrate` applies the committed SQL in `drizzle/`. Verify this effective command on the production web service. Railway retires legacy `railway.toml` support on 2027-01-01, so move the settings into the service before that cutoff. [Railway config reference](https://docs.railway.com/config-as-code/reference)
- Before the first deployment against a push-built database, follow the [baseline cutover](DATABASE_MIGRATIONS.md#the-baseline).
- Verify `GET /api/health` reports schema checks as healthy for:
  - source ops
  - privacy request storage
  - account lifecycle tables
- If schema health is degraded:
  - do not treat the deploy as launch-ready
  - restore parity before enabling launch-critical workflows such as privacy request handling or account deletion

## Scheduler / cron requirements

- Source ingestion and listing expiry run on a recurring call to:
  - `POST /api/source-ops/run-due`
- Protect the endpoint with either:
  - a privileged authenticated session, or
  - `x-source-ops-secret` matching `SOURCE_OPS_SECRET`
- Recommended cadence:
  - every 15 minutes for production
  - every 60 minutes for low-volume staging environments

### Railway cron service

Create a second service in the same Railway project from this repository:

1. Settings → Config-as-code → path: `/railway.cron.toml`. This step is
   required. Railway config files override dashboard settings, and the default
   `railway.toml` would start the web app and run migrations. The cron file
   sets the start command (`node scripts/trigger-run-due.mjs`), the schedule
   (`*/15 * * * *`), no pre-deploy command and no build.
2. Variables:
   - `SOURCE_OPS_URL`: the public app URL, for example `https://knowledgebasket.org`
   - `SOURCE_OPS_SECRET`: a reference to the web service's `SOURCE_OPS_SECRET`
3. After the first deploy, check that the service shows the cron schedule and
   that its logs show `run-due complete` or `Skipped`.

Each run exits 0 when the pass finished or another pass was already running,
and 1 otherwise, so failed runs show up in the service's deploy history.

### How a pass behaves

- One pass at a time. A second caller gets HTTP 409 and nothing starts.
- A source is never ingested twice at once: scheduled runs, admin retries and
  manual imports share a per-source lock. A busy manual import answers 409.
- A pass stops starting new sources after 10 minutes. The rest are reported as
  `deferredForBudget` and stay due for the next pass.
- Runs left `running` by a crashed or redeployed process are closed as failed,
  always under the source's lock, so a live run is never closed. When the
  source next runs, rows older than 30 minutes are closed; each pass also
  closes rows older than 6 hours. The count is reported as `staleRunsClosed`.
- If a run's database connection drops, it loses its lock and stops before its
  next write phase, so another runner cannot overlap it.
- Lock connections are opened separately from the app's pool, one per held
  lock, and closed when the lock is released.
- The expiry sweep runs after ingestion in the same request.

## Starter source activation

- Do not enable the full discovered source inventory at launch.
- Start with a small vetted set and expand only after operators can keep review volume healthy.
- Minimum activation bar for a source:
  - staged preview returns sane normalized records
  - duplicate rate is low enough that review stays manageable
  - fetches succeed without repeated auth, parse, or quota failures
  - at least one manual import has been reviewed end to end
  - the source has a clear owner who can quarantine or retry it when quality drops

Recommended launch habit:

1. Seed the starter sources.
2. Manually test each source in `/admin/sources/[id]`.
3. Enable only the sources that meet the activation bar.
4. Confirm `/admin/sources/health` stays readable after the first scheduled runs.

## Publishing and source changes

Each source has one publishing choice on `/admin/sources/[id]`:

- **Review every item.** Everything waits in the review queue.
- **Publish new items automatically.** New items publish without review; changes
  to items already on the site wait for review.
- **Publish new items and changes automatically.** Changes to items this source
  published also apply without review. Fields someone edited on the site are
  kept.

Automatic publishing also needs a source confidence score of 4 or 5, a
candidate confidence of at least 0.82, and no error-level or blocking quality
flag. Anything else goes to review.

How changes are detected:

- Each run fingerprints every item as the source lists it, before AI
  enrichment. Case, images and application links count; whitespace and the
  organization or venue the site matched do not. The link from a published
  item back to its source stores the fingerprint it was published from.
- Items are matched to that link by the source's own item id, or by the item
  URL when the source gives no id.
- Same fingerprint: the item is skipped as a duplicate. Different fingerprint:
  a new update candidate is queued. The approved candidate stays as history.
- An open candidate with the same fingerprint is left as it is, so a
  `needs_info` note survives reruns. A rejected version is never queued again,
  even if the source changes and then reverts to it.
- Changes apply automatically only while the listing is still published and
  has a record of what the source last said. If someone unpublished, rejected
  or cancelled it, or it was published before that record existed, the change
  waits for review.
- An automatic approval never overrides a reviewer: if someone rejects or
  marks the candidate `needs_info` while the run is going, their decision
  stands.
- Updates never clear a listing's organization or venue. Automatic updates
  only fill one in when the listing has none; replacing one needs a reviewer.
- Events with no date in the source are rejected at import rather than given
  today's date.
- Links and open candidates from before this existed have no fingerprint. The
  first run after deploy records one and treats the item as unchanged. Open
  `needs_info` candidates keep their status and notes even when AI enrichment
  changed their wording.

## Alert ownership

- Assign an owner for:
  - `GET /api/health` failures
  - `POST /api/reindex` failures or stuck index rebuilds
  - `POST /api/source-ops/run-due` failures and repeated degraded/broken sources
  - SMTP delivery failures and auth-email regressions
  - unhandled server exceptions reported through Sentry and/or `ERROR_WEBHOOK_URL`
- Keep one dashboard or saved query per area so on-call review is not dependent on admin UI memory alone.
- Before GA, verify each alert path reaches a human inbox or paging destination.

## Backups and recovery

- Postgres:
  - run regular logical dumps with `pg_dump`
  - test restore into staging before launch
- Object storage:
  - back up the MinIO bucket with bucket replication or scheduled sync
  - uploaded asset URLs are served through `/uploads/*`, so object keys are the recovery source of truth
- Search:
  - Meilisearch is rebuildable from the canonical Postgres data
  - recovery step is `POST /api/reindex` after DB restore

## Restore drill

Run one full restore drill in staging before launch and record the exact timestamps/results.

1. Restore the latest Postgres backup into staging.
2. Restore the object-storage bucket or sync a recent snapshot.
3. Boot the app with the staging production env contract.
4. Run `POST /api/reindex`.
5. Verify `GET /api/health` is healthy.
6. Spot-check `/search`, `/events`, `/account`, and a representative uploaded asset.
7. Trigger `POST /api/source-ops/run-due` once and confirm the scheduler path still works after restore.

## Incident checks

- Search looks empty:
  - check `GET /api/health`
  - inspect `/admin/settings/search`
  - run a scoped or full reindex
- New imported content is not appearing:
  - check `/admin/sources/health`
  - inspect recent batches and fetch logs
  - rerun the affected source or `POST /api/source-ops/run-due`
- Uploads 404:
  - confirm `MINIO_ENDPOINT`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, and `MINIO_BUCKET`
  - check object-storage status in `GET /api/health`
- Privileged operations fail:
  - verify moderator/admin session state
  - verify `REINDEX_SECRET` / `SOURCE_OPS_SECRET` for automation callers

## Logging

- Server logs are emitted as structured JSON to stdout/stderr.
- Unhandled server errors are captured in `hooks.server.ts`.
- Search compatibility-mode fallbacks, rate limiting, reindex runs, and source-op runs are logged explicitly.
