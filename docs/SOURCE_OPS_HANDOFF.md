# Import and review sources

New sources start disabled. Keep review on until a test import and the resulting public listing agree on the title, date, location and destination. The [deployment runbook](PRODUCTION_RUNBOOK.md) covers scheduling and the rules for automatic updates. Follow [database migrations](DATABASE_MIGRATIONS.md) before starting the app.

## Runtime Behavior

### Preview flow

`previewSource(sourceId)`:

1. Loads the source record and validates adapter config
2. Fetches source content
3. Discovers feed/list/API items
4. Normalizes records into a shared multi-coil shape
5. Runs shared detail enrichment, structured extraction, link classification, and image discovery
6. Optionally runs AI enrichment through OpenAI or Claude when the source opts in, a provider is configured and the record looks incomplete or conflicted
7. Runs entity matching, quality flagging, and dedupe checks
8. Returns staged preview data without writing source-op rows

This powers the “Test source” flow on `/admin/sources/[id]`.

### Persisted ingest flow

`ingestSource(sourceId, options)`:

1. Creates a `source_runs` row for the execution
2. Runs the same staged preview pipeline and writes `source_run_stages`
3. Writes `source_fetch_log`
4. Creates an `import_batches` row linked back to `source_runs`
5. Upserts `imported_candidates` for `new`, `update`, and `ambiguous`
6. Stores candidate evidence in JSONB:
   - `fieldProvenance`
   - `urlRoles`
   - `imageCandidates`
   - `extractedFacts`
   - `qualityFlags`
   - `confidence`
   - `diagnostics`
7. Skips exact `duplicate` candidates from the review queue
8. Updates source runtime fields:
   - `lastCheckedAt`
   - `lastSuccessfulFetchAt`
   - `lastContentHash`
   - `lastContentChangeAt`
   - `consecutiveFailureCount`
   - `totalItemsImported`
   - `nextCheckAt`
   - `healthStatus`
9. Updates run-level metrics such as missing-image rate, low-confidence rate, and detail-enrichment failure rate
10. Optionally auto-approves eligible candidates

### Scheduler flow

`runDueSources()`:

- selects due sources with:
  - `enabled = true`
  - `quarantined = false`
  - `status = 'active'`
  - non-null `adapterType`
  - `ingestionMethod` not in `manual_only`, `manual_with_reminder`
  - `nextCheckAt <= now` or `lastCheckedAt is null`
- runs sequentially with default batch size `10`
- acquires a global advisory lock for the scheduler run
- acquires a per-source advisory lock for each source execution

`runSourceNow(sourceId, trigger)` is used for:

- scheduler runs
- admin retry actions
- other explicit one-off execution paths

### Review and publish flow

Candidates move through `/admin/sources/review` and `/admin/sources/review/[id]`.

Current behavior:

- `new` candidates can be approved directly
- `update` candidates must have a canonical match and then publish into the matched live record
- `ambiguous` candidates must be resolved before approval
- bulk approve/reject is limited to safe `new` candidates without canonical matches

`approveCandidate()` now:

- creates or updates the real live content row in the target coil
- computes a merge plan for source-managed fields on update approvals
- preserves curator-edited live values when they differ from the last accepted source snapshot
- updates or creates the canonical record
- stores the latest accepted source-managed values in `canonical_records.source_snapshot`
- upserts source-to-canonical links
- syncs shared published `record_links` and `record_images` evidence
- writes merge history
- marks the candidate as approved or auto-approved

Supported publish targets:

- `events`
- `funding`
- `jobs`
- `red_pages`
- `toolbox`

### Weekly review digest

With `REVIEW_DIGEST=on`, the private ingestion Worker checks for the Monday 08:00 Pacific digest on each scheduled pass. Cloudflare Email Service delivers the summary. A database slot prevents duplicate sends.

The email covers:

- how many candidates wait for review, by coil, and the ten that have waited longest, with their flags and links to their review pages
- how many items trusted sources published without review in the past week, by coil
- enabled sources whose health is degraded, unhealthy, stale, broken or needs sign-in, or that failed three checks in a row

Recipients are `REVIEW_DIGEST_TO` (comma-separated) when set, otherwise every moderator and admin who is not banned. Set `REVIEW_DIGEST=off` to stop it. Weeks with nothing to report send nothing.

Each week is claimed once in `site_settings` (`review_digest_last_slot`), so several replicas or a restart do not send it twice. If every send fails, the claim is released and the next check, 15 minutes later, tries again. After a first deploy the most recent Monday counts as due, so the first digest goes out within a few minutes.

### Public provenance

Public pages do not show where an imported listing came from. The links stay in `canonical_records` and `source_record_links`, and staff see them in the admin.

## Operator Runbook

### Seed the starter sources

```bash
pnpm tsx scripts/seed-sources.ts
```

With no arguments it reads `source-ops/data/coil-sources.json` and, when present, the `kb-data` starter file. Pass file paths to seed only those. `pnpm db:seed` runs it too.

The [149 catalog sources](../source-ops/data/coil-sources.json) load first. The first entry for a slug or URL wins. Imports run in one transaction. A matching row keeps its settings and edits, even if paused or retired. New entries require review with automatic publication off. A source that needs configuration starts in `configuring`. Entries without an adapter are visited by a person.

Each seed entry's `stewardNotes` records how the source was verified and its caveats. Read them before enabling a source. Every entry in `coil-sources.json` is validated by `tests/seed-sources.test.ts`: the adapter, where there is one, exists and supports the coils, and the adapter config passes validation.

Switching a seeded source on:

1. Open `/admin/sources/[id]`, run the preview and check titles, links and dates.
2. Enable it and set a cadence. Leave review required until a few runs look right, then raise its trust level if it has earned automatic publishing.

Sources that need setup first:

- `jobs-usajobs-indian-country-agencies` needs `USAJOBS_API_KEY` and `USAJOBS_USER_AGENT` (the email registered with the key).
- Two active sources cannot share a source URL or a fetch URL. When two sources query the same API endpoint, put the endpoint in `adapterConfig.fetchUrl` on the second one, as `funding-grants-gov-indian-health-service` does.

Reader settings:

- All adapters accept optional text values in `fixedValues`. Region, city, state and timezone fill gaps. `location_city` and `location_state` also fill an empty place on a directory entry. Other values, such as `event_type`, replace what the listing says.
- All adapters accept `skipTitles`, a list of short texts such as `["office closed", "council meeting"]`. A new item is left out when its title contains one of them as whole words, in any letter case. List each spelling, such as `canceled` and `cancelled`.
- JSON job sources need `fieldMap` entries for `title` and `url`. Map a field with a path or with paths in braces inside a template. URL templates encode each inserted value.
- HTML field rules can read job department and pay, read funding `rolling` prose, and use `find_date` to extract a date with a year from text. A pattern is matched against the text without its outer spaces.
- HTML funding is typed `grant`. Give the source a `funding_type` rule when it lists other things: the type is then `grant`, `fellowship`, `scholarship`, `loan`, `award` or `other` as the page states it, and otherwise empty.
- A funding status that reads "Last Deadline:" or "Most Recent Deadline:" and a past month or date counts as closed.
- HTML paging reads at most 20 pages.
- Grants.gov sources ask for `posted` opportunities only. A forecast has no deadline and would queue as open; it comes in once it is posted.
- A city holds one town. Choices of towns, buildings, counties and words such as `Remote` are left out of it, and `Remote` marks a job remote. A state written after one town ("Sacramento, California") moves to the state field.

What an import leaves out:

- New events that are over, new jobs and funding that have closed, and new jobs with no closing date that were posted 60 or more days ago. The source's check says how many. An item the source already brought in still gets its update.
- Anything in a description that is not listing text. Readers follow the link for the rest.

### Update sources that are already seeded

```bash
pnpm db:seed:sources --sync           # list the changes, write nothing
pnpm db:seed:sources --sync --apply   # write them
```

This brings seeded sources up to the seed file. It matches by slug and writes everything in one transaction. A second run finds nothing to change.

- It changes only the ingestion method, adapter type and config, source URL, fetch URL, cadence and steward notes. A new cadence also moves the next check. Everything else stays, including the enabled switch, status, health, holds, publishing choice and run history.
- A source the seed file marks manual becomes manual and is no longer fetched on a schedule. The list says when it is enabled.
- Sources edited by hand are skipped. The database does not record who changed a source, so the command compares values. If any of the settings above holds a value that no version of the seed file had, the whole source is left alone and listed.
- It also skips deprecated and disabled sources, and any source whose new URL another active source uses.
- Slugs found only in the seed file or only in the database are listed, not changed.
- Values that look like credentials print as `[hidden]`.

Earlier versions of changed entries are in `source-ops/data/coil-sources.history.json`. Before you change an entry in `coil-sources.json`, add a copy of the current one there. Without it, databases with the old values are treated as edited by hand and skipped.

### Test a single source manually

Use `/admin/sources/[id]` and run `Test source`.

Preview output includes:

- fetch summary
- parse errors
- normalized records
- staged diagnostics
- quality flags, confidence, URL roles, and image candidates
- extracted AI facts such as offers, people, location parts, and conflicts
- dedupe result counts
- candidate preview metadata

This path does not write fetch logs, batches, or candidates.

### Run an import manually

Use `/admin/sources/[id]` and run `Run import`.

This path:

- performs a persisted ingest
- writes run, fetch, batch, and candidate records
- updates runtime state
- may auto-approve candidates if the source is eligible

### Optional AI enrichment

Only when `aiEnrichment.enabled` is true and a provider is configured, the pipeline runs an `ai_enrich` stage with structured JSON output. Calls go through `src/lib/server/llm`, which supports two providers:

- OpenAI, through the Responses API with a strict JSON schema. The default model is `gpt-5-mini`, or `OPENAI_INGESTION_MODEL` if set.
- Claude, through `@anthropic-ai/sdk` with structured outputs. The default model is `claude-haiku-5-5`; `claude-sonnet-5-5` suits harder sources.

How the provider is chosen, first match wins:

1. `aiEnrichment.provider` in the source's adapter config (`openai` or `anthropic`)
2. `LLM_PROVIDER` (`openai`, `anthropic`, or `none` to turn AI off everywhere)
3. the prefix of the configured model (`claude-…` or `gpt-…`)
4. whichever key is set, `OPENAI_API_KEY` first, then `ANTHROPIC_API_KEY`

The model comes from `aiEnrichment.model`, then `LLM_MODEL`, then the provider default. A model that belongs to the other provider is ignored.

Each call has a 60-second timeout, which covers reading the reply, and up to three attempts. Rate limits, timeouts, dropped connections and server errors are retried with backoff. A `retry-after` of up to a minute is waited out in full; a longer one fails the call. A reply that doesn't match the schema is retried once. Refusals, truncated replies and other client errors are not retried. A failed record keeps its deterministic data, and the error shows on the run's `ai_enrich` stage.

Current behavior:

- Saved facts belong to one source item and version. A change of model alone does not replace them. Once a run reaches its allowance, the next run can pick up deferred items still awaiting review. A preview writes no results.
- it only runs for records that still look incomplete or conflicted after deterministic parsing
- it stores flexible facts in `imported_candidates.extracted_facts`
- it can fill safe gaps such as `cost`, parsed city/state/ZIP, or organizer/provider names
- it does not silently overwrite conflicting dates or other high-risk fields; those become conflicts and quality flags instead
- a link that only AI supplied, such as a registration URL, gets an `ai_suggested_link` flag. Like an AI-found conflict, the flag keeps the item out of automatic publishing, even from a trusted source
- source content is passed to the model as data, and suggested links must be `http` or `https`
- per-source adapter config can tune `aiEnrichment.enabled`, `aiEnrichment.provider`, `aiEnrichment.model`, `aiEnrichment.maxRecordsPerRun`, and `aiEnrichment.minDescriptionLength`

### Retry a source immediately

Use `/admin/sources/[id]` or `/admin/sources/health` and run `Retry source`.

This path uses the same scheduler-backed source execution service as automated runs.

### Curate a weak source safely

Recommended workflow for a newly added or noisy HTML/RSS source:

1. Turn off Check automatically, or put the source on hold, if scheduled runs should stop.
2. Edit its settings on `/admin/sources/[id]`. Changing the seed file affects future installs only.
3. Run `Test source` and inspect dates, links, images, warnings and possible matches.
4. Run one import and check the candidates before resuming the schedule.

### Run due sources

Use the action on `/admin/sources/health` with a moderator or administrator session. Cloudflare Cron Triggers also invoke the private ingestion Worker every 15 minutes. The site calls it through the `INGESTION` service binding. See the [runbook](PRODUCTION_RUNBOOK.md) for local testing and service configuration.

### Auto-approve policy

Auto-approve is intentionally narrow.

A candidate is only auto-approved when all of these are true:

- ingest call enables auto-approve
- source has `autoApprove = true`
- source has `reviewRequired = false`
- source `confidenceScore >= 4`
- candidate dedupe result is `new`

Auto-approve never applies to:

- `update`
- `ambiguous`

Auto-approved candidates are published through the same real publish path as manual approvals.

## Health Dashboard Meaning

`/admin/sources/health` currently surfaces:

- due-now count
- latest scheduler run summary
- per-adapter success/failure patterns
- stale/broken/auth-required/degraded source groupings
- duplicate-heavy sources
- low-yield sources
- repeated fetch/parse error groupings
- update-heavy sources
- approval-rate summaries
- needs-curation sources derived from config validation, poor yield, or repeated failures

The dashboard is derived from existing source, fetch-log, and batch data. There is no separate telemetry table.

`/admin/sources/[id]` now also surfaces:

- config validation status
- batch quality summary
- candidate outcome summary
- recent repeated errors
- next-check and recent runtime context stored on the source row
