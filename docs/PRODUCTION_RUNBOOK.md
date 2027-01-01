# Production runbook

## Required infrastructure

Use the [SvelteKit Worker](../wrangler.jsonc) for traffic and the [private ingestion Worker](../wrangler.ingestion.jsonc) for scheduled jobs and service calls. Both connect to the same Neon database. Configure [Cloudflare Email Service](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/) for the verified sender domain and create the private R2 bucket `knowledgebasket-uploads`. Leave public bucket access disabled.

This configuration targets [Workers Paid](https://developers.cloudflare.com/workers/platform/limits/). The ingestion Worker allows up to five minutes of CPU per invocation for parsing large feeds. The web Worker keeps the default limit and uses [Smart Placement](https://developers.cloudflare.com/workers/configuration/smart-placement/) for database traffic. Both disable public preview and workers.dev URLs. Attach the web Worker to the canonical domain through Cloudflare before switching traffic. Do not attach a route to ingestion.

The [rate limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) shares an auth POST budget of 20 per client IP per minute within each Cloudflare location. Keep its namespace ID unique in the account. The existing form and Better Auth limits remain in force.

The site streams objects at `/uploads/<key>`. Anyone who knows a URL can read that object. Reserve the bucket for public site media and documents. Keep exports, credentials, private attachments and database backups out of it.

## Worker configuration

Store secrets separately for each Worker in Cloudflare. Use the dashboard or `wrangler secret put` with the matching config. Keep values out of version control, client code, build logs and command arguments. Both configs preserve dashboard variables.

| Variable                      | Web                                                 | Ingestion                                                            |
| ----------------------------- | --------------------------------------------------- | -------------------------------------------------------------------- |
| `DATABASE_URL` (secret)       | Pooled Neon URL with TLS                            | Direct Neon URL with TLS. Session locks require a stable connection. |
| `ORIGIN`                      | Canonical HTTPS origin                              | Same site origin for review links                                    |
| `PUBLIC_ASSET_BASE_URL`       | Site origin plus `/uploads`, no trailing slash      | Same value for normalizing legacy media                              |
| `BETTER_AUTH_SECRET` (secret) | Preserve the existing value, at least 32 characters | Omit                                                                 |
| `EMAIL_FROM`                  | Verified sender address                             | Same address if sending digests                                      |

Use the Neon hostname, database and role for the intended branch. Use `sslmode=require` and avoid driver-incompatible connection options. The application uses request-scoped postgres.js clients. The site never needs R2 API credentials. The Worker bindings provide storage, service calls and email.

Optional web integrations include paired Google OAuth credentials and analytics. Give optional source API credentials only to ingestion. Leave `CONTENT_EXPIRY_SWEEP` and `REVIEW_DIGEST` off until the affected listings and recipients have been reviewed. The expiry flag controls writes that mark listings closed. Browse pages, search and the sitemap apply expiry on read even with the sweep off. Jobs and grants without a deadline drop out after 60 days from the latest of creation, publication and source confirmation. Open-until-filled jobs and rolling or ongoing grants are exempt from the 60-day rule. Review the affected listings with the [read-only launch audit](../scripts/launch-live-checks.sql). See [source operations](SOURCE_OPS_HANDOFF.md).

## Release and cutover

1. Rehearse on an isolated Neon branch and a separate private R2 bucket with distinct Worker names, service targets and schedules. A staging cron must never use production data.
2. Run `pnpm install --frozen-lockfile`, `pnpm check`, `pnpm lint`, `pnpm test` against disposable data and `pnpm check:deploy`. The last command packages both Workers without publishing.
3. Back up the database and objects. Copy existing uploads into R2 preserving keys and content types. For legacy links under `/resources/`, copy those files to the same key under the `resources/` prefix in R2. Compare inventories, byte counts and sample checksums. Audit absolute URLs pointing at the old host before switching traffic. Keep the originals until the rollback window closes.
4. Arrange a brief write freeze and final object sync. Stop the previous scheduler. Confirm the approved release targets the intended Neon branch, then apply [reviewed migrations](DATABASE_MIGRATIONS.md) once with `pnpm db:migrate` using the direct connection. Stop on failure. Neither Worker runs schema changes at startup.
5. With release approval, configure both Workers and deploy ingestion first. Its schedule is empty at launch (`triggers.crons` is `[]`), so nothing runs until a schedule is added. Deploy the built web Worker second. Ensure the service binding targets the matching ingestion version.

```sh
pnpm exec wrangler deploy --config wrangler.ingestion.jsonc
pnpm exec wrangler deploy --config wrangler.jsonc
```

6. Verify the new origin, then switch traffic and release the write freeze. Run `pnpm launch:check <origin>` (read-only; add `--forbid`, `--hidden` and `--search` for known private values, hidden pages and search terms): it must end with `0 failed`. `/api/health` alone is not enough: it stays `ok` with a wrong `ORIGIN`, a missing email binding, a stopped ingestion Worker or a locked table. Test a password reset, an authenticated admin page, an image upload, a ranged PDF download and a search before and after hiding a test record. Check `/api/health` for database, schema, storage and configuration readiness. Test an admin source preview and a manual due pass in `/admin/sources/health`. After enabling a schedule, confirm the first scheduled pass in Workers logs and on that page. Check actual email delivery separately.
7. Retire the old web, search, scheduler and storage services only after the verification and rollback window. Search needs no import or rebuild.

For local image collections, `pnpm images:sync` writes files from `static/uploads`, processed landscapes and an optional default logo. Use a temporary bucket-scoped token via `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET`. This can overwrite matching keys. It does not copy a remote bucket or grant public access.

### Copying the old bucket and resources to R2

`pnpm assets:copy-bucket` copies objects from the old S3-compatible bucket (MinIO) into R2 with the same keys and content types. With `--resources-dir <path>` it also copies the old `/resources` disk under `resources/`. Set `SOURCE_S3_ENDPOINT`, `SOURCE_S3_ACCESS_KEY_ID`, `SOURCE_S3_SECRET_ACCESS_KEY`, `SOURCE_S3_BUCKET` (and `SOURCE_S3_REGION` if not `us-east-1`) for the source, and the `R2_*` variables above for the destination. Endpoints and credentials are never printed.

`/uploads/<key>` serves a key to everyone only when it is under `system/`, `placeholders/`, `brand/`, `organizations/` or `venues/`, or when a typed media field of a record a signed-out visitor can see links to exactly that key: image, logo, file and avatar columns, image lists, and `<img src>` / `<a href>` in rich text the site renders (event, job, funding, Toolbox and Red Pages descriptions, Toolbox bodies, homepage sections), and only from the record type that owns the key's folder. Plain text, such as an organization's About or a venue description, never makes a file public. The list is `PUBLISHING_SOURCES` in `scripts/lib/media-policy.mjs`. Files of anything else, such as a pending submission or a listing taken down, go to moderators and admins only, and everyone else gets a 404. Because that route decides who sees a file, the script copies every object linked from any record, whatever its status, so a pending or hidden record keeps its image when it is approved; plus the always-public prefixes `system/` and `placeholders/` (shipped site imagery; replace the list with repeated `--public-prefix <prefix>`). It reads the links from `DATABASE_URL` with read-only queries: image, file and logo columns plus `/uploads/`, `/kb-uploads/` and `/resources/` links inside descriptions and toolbox bodies, on every event, funding, job, toolbox resource and Red Pages business; every organization logo and venue image; every avatar; and the brand logo, favicon, `homepage_config` and its draft. An absolute link counts only on a storage host: the hosts of `PUBLIC_ASSET_BASE_URL` and `ORIGIN`, those in `LEGACY_ASSET_HOSTS`, any named with `--storage-host <host>`, and local hosts; an `/uploads/` path on another site is not ours. Without `DATABASE_URL` it refuses to run unless `--include-unlinked` is given, which copies every object as before.

Each left-out object is printed as `not linked from any record, left out: <key> (<size> bytes)` with a count and byte total, and is not copied or compared; before retiring the old bucket, copy them with `--include-unlinked` or accept losing them. The copy also warns about saved media URLs on storage hosts outside the three recognized paths. Review those addresses before retiring the old host. A linked key that neither bucket has is printed as `error: linked from a record but missing in the source and the destination: <key>` and makes the run exit non-zero, dry runs and `--check-only` included. Find the file, or, once it is accepted as lost, list its key in a file (one per line, `#` comments allowed) and pass `--known-missing <file>`; listed keys print as `known:` and no longer fail the run. Objects already in R2 that are not linked (from an earlier full copy) are listed as `in destination but not linked: <key>`; the script never deletes, so remove them by hand if needed, for example `npx wrangler r2 object delete <bucket>/<key> --remote` for each listed key.

```sh
pnpm assets:copy-bucket --dry-run --resources-dir /path/to/resources   # list what would be copied
pnpm assets:copy-bucket --resources-dir /path/to/resources --verify-sample 50
pnpm assets:copy-bucket --check-only --resources-dir /path/to/resources       # compare only
pnpm assets:copy-bucket --include-unlinked --resources-dir /path/to/resources # copy everything
```

It skips objects already in R2 with the same content and serving headers, so a rerun is a delta sync. Same content means same size and equal ETags that are both plain MD5 (single-part uploads; local resources files are hashed with MD5). When either ETag is multipart or missing, size and dates prove nothing, so the object is copied again on every run. Serving headers are `Content-Type`, `Cache-Control`, `Content-Disposition` and `Content-Encoding`, read with a HEAD request on both sides; a difference is copied again too. Every copy is a single upload, so a copied object's R2 ETag is its MD5. After copying it checks every object by the same rules, compares the SHA-256 of both copies for each key whose ETags cannot decide, prints counts and bytes per top-level prefix, lists each key that is missing or differs, and exits non-zero if any does. `--check-only` runs only that check (nothing is copied), for example just before cutover. `--verify-sample N` also compares SHA-256 and content type for N random objects. R2 objects outside the copied set are counted but not compared. Each object is sent in one request, so objects over 5 GiB are not supported.

### Rewriting stored file URLs

`pnpm assets:normalize-legacy` rewrites stored image and logo URLs on local hosts (localhost, private networks, `*.local`) to `PUBLIC_ASSET_BASE_URL`. To include the old public MinIO or Railway host, name it with `LEGACY_ASSET_HOSTS` (comma-separated) or `--legacy-host <host>`; other hosts are never rewritten. `/kb-uploads/<key>` and the base path both map to `/uploads/<key>`. Run with `--dry-run` first: it prints every change and writes nothing to the database. A run that writes needs `--save-changes <file>`: before the first write it saves every planned change (table, id, column, `before`, `after`) there as JSON with `"status": "planned"`, readable by the owner only, and refuses to start if the file exists or cannot be written. When it finishes it replaces the file with what it applied (`"status": "applied"`) and what it skipped. If a run stops partway, the planned file still covers everything it wrote.

It covers image and logo columns on events, funding, jobs, toolbox resources (including `file_url`), Red Pages businesses, organizations and venues, and absolute links on those hosts inside their descriptions and Toolbox bodies (only the link changes, the text around it stays); user avatars (`user.image`, without touching the user's `updated_at`); and the `site_settings` keys `brand_logo_url`, `brand_favicon_url`, `homepage_config` and `homepage_config_draft`. Imported `record_images` and `record_links` are not touched: only imports write them, with the source's own URLs.

Each row is written only if every column being changed still holds the value that was read, so an edit made while the script runs is never overwritten. Such rows are printed as `skipped (changed while running)`, left out of the saved file, and the script exits non-zero; rerun it (a rerun only changes what is still on an old host, and is a no-op once everything is rewritten).

To undo, run `--revert <saved file>` (add `--dry-run` to preview). It sets each saved `before` back only where the column still holds the saved `after`; anything edited since is skipped and reported, with a non-zero exit. Reverting a planned file from a run that stopped also skips the entries that run never applied, which is expected. It refuses entries naming tables or columns outside the list above. `PUBLIC_ASSET_BASE_URL` is not needed for a revert.

```sh
LEGACY_ASSET_HOSTS=old-bucket.example.com pnpm assets:normalize-legacy --dry-run --save-changes url-rewrite-preview.json
LEGACY_ASSET_HOSTS=old-bucket.example.com pnpm assets:normalize-legacy --save-changes url-rewrite-applied.json
pnpm assets:normalize-legacy --revert url-rewrite-applied.json --dry-run   # undo, preview first
```

Incoming requests for `/kb-uploads/<key>` redirect to `/uploads/<key>`.

## Scheduled work

Scheduled imports start paused because the ingestion Worker ships with an empty cron configuration. After operators add a 15-minute trigger, Cloudflare calls the private Worker on that schedule. Each pass selects up to ten due, active sources, skips manual-only and quarantined entries and stops starting imports after ten minutes. A pass lock prevents duplicate work. A separate per-source lock protects manual imports and retries. The optional expiry sweep runs after a completed pass. Review digests use a database slot to prevent duplicate delivery.

Run individual sources from their admin pages. Run a due pass from `/admin/sources/health`. There is no public cron URL or scheduler secret. For a local schedule check, run `pnpm dev:ingestion` with a disposable database and request `/cdn-cgi/handler/scheduled` on the local Wrangler server.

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
2. If the database was seeded before, bring its sources up to the current seed file. Seeding alone does not change them. Run `pnpm db:seed:sources --sync` and read the list. Then run `pnpm db:seed:sources --sync --apply` to write it. Review anything it skipped in the admin. See [source operations](SOURCE_OPS_HANDOFF.md#update-sources-that-are-already-seeded).
3. Manually test each source in `/admin/sources/[id]`.
4. Enable only the sources that meet the activation bar.
5. Add the cron trigger when ready to start scheduled imports. Check `/admin/sources/health` after the first runs.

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

## Monitoring and rollback

Watch Workers logs for server exceptions, delivery failures and failed scheduled invocations. Inspect per-source results and quarantine repeatedly failing feeds in the admin UI. Check Neon connection usage and query latency. A healthy database check alone does not confirm the scheduler or email path.

Queries have no time limit of their own: a table lock or a slow query makes pages wait until it ends, while `/api/health` keeps answering `ok`. A limit on the application's database role (`alter role <role> set statement_timeout = '10s'`) turns that into an error after ten seconds and clears by itself. It also applies to `pnpm db:migrate` when that uses the same role, so lift it for a migration that needs longer. Workers logs can contain session tokens and email addresses when a database error is logged: treat them as sensitive.

Retain a tested Neon restore point and a separate object backup. Practice restoring both to staging and check representative pages, search, source history and media links. To roll back, pause scheduling, restore a compatible pair of Worker versions and reconnect the matching bucket. If traffic must return to the prior hosting stack, first reconcile writes, uploaded objects and any external search index on that stack. Restart only one scheduler. Never replace current production data with a stale snapshot to undo an application release.

### Going back to the old hosting stack

Prepare and rehearse the Railway fallback before migrating production. The old migration runner rejects a ledger containing migrations it does not know, so verify the fallback service's effective deployment settings and clear the pre-deploy migration command before any redeploy of the old revision against the newer schema. Rehearse with a disposable copy of the migrated database.

Railway's [Config as Code](https://docs.railway.com/config-as-code) and [Infrastructure as Code](https://docs.railway.com/infrastructure-as-code) docs give January 1, 2027 as the cutoff for reading `railway.toml`. Before that date, move the fallback deployment settings to the Railway service settings or migrate the configuration using the linked Railway guide. Check the effective build, start, health check and restart settings, and confirm that the fallback deployment has no pre-deploy migration command. Verify those settings on the service before relying on the fallback.

After traffic returns to the old site:

- Records, sign-ins and sessions made on the new site are all there: both sites use one database.
- Files uploaded on the new site exist only in R2. `pnpm assets:copy-bucket --check-only` lists them as `only in the destination`. To bring them back, run `pnpm assets:copy-bucket --to-old-site` with the `SOURCE_S3_*` and `R2_*` values swapped (R2 as the source, the old bucket as the destination). `--to-old-site` copies only the files the new site shows anyone (the same rule, from `scripts/lib/media-policy.mjs`), because the old site serves everything in its bucket to anyone, and lists every object already in the old bucket that the rule does not make public as `in the old bucket but not public: <key>`, including files only the old site ever had. Nothing is deleted; remove those there. That run also puts `resources/` into the old bucket, so leave out `--resources-dir` on later runs towards R2.
- Rewritten file URLs keep working, because the old site also serves `/uploads/<key>`. Old `/kb-uploads/<key>` links only redirect on the new site.
- The old search index does not know about changes made on the new site until `POST /api/reindex` runs on the old site. Retry if it times out.

Going forward again: rerun `pnpm assets:copy-bucket` so files uploaded on the old site in the meantime reach R2.
