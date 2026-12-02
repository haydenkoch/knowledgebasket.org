# WordPress backend migration

## Approved direction

WordPress owns public accounts, authentication, roles, editorial content, organizations,
venues, submissions, moderation, favorites, follows, saved searches, personal feeds,
notification preferences and ingestion administration. SvelteKit retains the current
public design and URLs. Search and object storage remain separate services managed
through the WordPress integration.

Use native WordPress content/user APIs and admin patterns. Use plugin-owned indexed
tables for relational and high-volume application records. Run imports and notifications
in background workers driven by a real scheduler, not public page requests.

The previously proposed permanent Postgres content projection is superseded. Postgres
is temporary during the incremental migration, because existing frontend loaders and
application features still query it. Its presence is not evidence that migration is complete.

## Local verification on 2026-09-26

- Type checking passes with zero errors and zero warnings.
- Thirteen focused protocol, content-adapter and rehearsal-boundary tests pass.
- Native WordPress HTTP login/signup/reset flows pass, including email delivery to
  Mailpit, role changes, disabled accounts, native logout, session revocation,
  single-use reset links, CSRF rejection and authorization-code/nonce replay rejection.
- The direct SvelteKit hook response now includes its secure cookies. Previously,
  queuing them on `event.cookies` without calling `resolve` lost the login state.
- PHP content smoke passes for all seven record types, stable IDs/slugs, typed fields,
  sanitization, parent visibility, ongoing events, private-field exclusion and role caps.
- The preserved events page was observed in the browser with imported content. The
  imported set contains 86 events, mostly historical; two dated future events are visible
  in the current default date range. A disposable Gutenberg draft was edited and saved
  through the browser. Whole-application browser acceptance remains outstanding.
- Editor REST smoke covers block rendering, structured metadata snapshot/restore, partial saves,
  submission and editorial approval, owner isolation, anonymous denial, hidden relationships,
  staff-only fields, and rejecting dynamic query blocks. Fixtures are removed after checks.
  Existing imported metadata also round-trips through native REST for all seven types.
- Chrome's Gutenberg canvas and SCF Events panel were observed together. A disposable
  draft saved a paragraph, title, event type and host organization in one Save draft
  action. Database readback confirmed all values and a complete latest metadata revision.
  The Mac locked before reload verification; Safari and mobile acceptance remain pending.
  Codex's embedded browser still aborts the Gutenberg blob iframe. A warning explains
  when the frame cannot load; no browser security restriction is bypassed.
- SCF save/load smoke passes for repeaters, UTC conversion, UUID relationships, revisions
  and index restore, partial saves, CSRF, ownership, staff fields and hidden relationships.
  A selected hidden-organization label leak was fixed before the passing run.
  A blank concealed relationship is rejected without removing the stored link; an
  editor must resolve it before the member can save again.
  A separate read-only check loaded all 86 imported events through SCF and validated
  their submitted field shapes without changing the records; none failed validation.
- The owner explicitly approved fixing and rerunning targeted failed checks.

Use Node 24 with `--use-system-ca` for the local HTTP smoke scripts so HTTPS trusts
Portless's installed local certificate. Certificate verification stays enabled.

## Live source and private backup

Railway project `knowledge-basket`, production environment, hosts the live app from
`haydenkoch/knowledgebasket.org`, PostgreSQL 18.6, MinIO and Meilisearch.

The owner authorized registering this Mac's existing public SSH key and making a
private migration backup. The registered key is named `knowledgebasket-migration-mac`.
SSH was not used because no trusted host key was available. No SSH verification
setting or known-host entry was changed.

Instead, Railway's authenticated volume file API supplied the public PostgreSQL CA
and server certificates. Database reads verified that CA and pinned the server
certificate; `pg_dump` used `verify-full`. No private TLS keys or Railway service
credentials were copied into the checkout or backup. Account password hashes are
present in the private database archive and must be treated as sensitive.

Backup directory, outside Git and mode 0700:

`/Users/hayden/dev/knowledgebasket-backup-20260926-CXBATV`

- `production.pgdump`: 537,492 bytes, mode 0600, SHA-256
  `a2cf1f539d834bb3af2a572ac2478b6f0a590de26b3c77aaac78a6fbf89509a8`.
- `database-manifest.json`: exact row counts from a read-only snapshot immediately
  before the dump. It contains 42 application tables and 9 users.
- `restore-verification.json`: full PostgreSQL 18 restore passed with no unvalidated
  constraints. The disposable restore container had no network or published ports.
- `media/` and `media-manifest.json`: 198 current MinIO objects, 206,666,823 bytes.
  Each download matched its listed ETag and size; the manifest records a SHA-256
  hash per local file. This is not a backup of historical object versions.
- `wordpress-content.json`: original content-only export from the restored snapshot.
- `wordpress-content-reviewed.json`: reviewed import and its transformation log.

Production queries were read-only. No production content, account, deployment,
environment variable, storage object or database schema was changed. Registering the
owner-approved SSH key was the only Railway account configuration change.

## Local editorial import

Local WordPress now contains 317 indexed records:

| Type | Records |
| --- | ---: |
| Organizations | 53 |
| Venues | 45 |
| Events | 86 |
| Funding | 11 |
| Jobs | 39 |
| Toolbox resources | 68 |
| Red Pages | 15 |

The original 302 content records retain their UUIDs and slugs. Readback also checked
publication state and organization, venue and parent-event relationships, with no
mismatches. No legacy user accounts were imported or merged.

All 15 original Red Pages listings lacked an organization. With the owner's approval,
the importer created one separate draft organization for each and saved the explicit
mapping in the reviewed manifest. It did not merge any existing organizations.

The legacy organization and venue tables had no publication state. To restore the local
public frontend, the original 38 organizations and 45 venues were published using the
exact IDs from the original source export. The 15 newly created placeholder organizations
remain drafts. Their Red Pages listings remain hidden until those organizations are reviewed
and published. Public reads still hide children of draft/private/unlisted parents.

The import converted 68 root-relative media URLs to absolute live-site URLs and kept
two valid job application `mailto:` links. The source export remains unchanged.
Media is backed up but not yet imported into WordPress's attachment library or local
object storage. Imported links currently refer to the live asset URLs.

## WordPress editorial experience

- The CMS root redirects to the retained public frontend; `/wp-admin/` opens a Knowledge
  Basket overview with links to each content type, submissions, profile and user management.
- Seven content types use Gutenberg. Descriptions support semantic core blocks (paragraphs,
  headings, lists, quotes, images/galleries, tables, files and code). Dynamic query blocks,
  embeds and data bindings are refused. Custom blocks should be added only with a matching
  safe frontend renderer. Events now use Secure Custom Fields; other types retain the
  existing Listing details sidebar during this staged editor change.
- For types other than Events, the Listing details sidebar groups fields by task, with field search, searchable relationships,
  native date/time controls, selects/toggles, token lists, media-library selection, and row-based
  pricing, hours and social links. No JSON editing is required. Time inputs explicitly name
  the browser timezone and store UTC instants; the event's display timezone remains separate.
- Native post lists retain search, status tabs, pagination, bulk actions and Screen Options.
  Added columns show organization, event date and effective public access. Filters cover
  access, organization and upcoming/past/undated events; event dates are sortable.
- Registered members can create and edit their own drafts/pending submissions and remove
  their own unpublished records. They cannot publish, edit others, edit published records,
  upload files, feature/verify listings, or read private editorial metadata. Editors review and
  publish through the native editor. Frontend submit links enter this WordPress workflow.
- Core revisions include structured metadata. Native Users provides role/profile/password
  management; its access column and profile control expose account disabling/session revocation.
- Theme/Site Editor/Customizer screens are hidden or redirected because they cannot style
  the public Svelte site. Existing theme/sample content is preserved, not deleted.
- Core draft, pending, published, scheduled and trash workflows remain available. Bespoke
  rejected/cancelled/closed status controls and published-member amendment workflows remain
  unfinished; do not claim these are complete.

## Free plugin/admin milestone

Local plugins installed from WordPress.org:

| Plugin | Version | Local state |
| --- | --- | --- |
| Secure Custom Fields | 6.9.5 | Active; Events only |
| Media Library Organizer | 2.1.4 | Active; native media categorization |
| Advanced Media Offloader | 4.5.2 | Installed, inactive; no R2 configuration |

The Events screen keeps Gutenberg for the description and uses six native SCF tabs:
Essentials, Schedule, Location, Registration, Images and Editorial. Fields include
searchable relationships, event-timezone date pickers, toggles and repeaters. Conditional
controls hide irrelevant location/virtual fields without silently deleting their values.
The format control explains that preserved values can still appear publicly.

SCF is an editing interface over the existing `_kb_data` contract, not a second storage
system. Saves use the existing validator, ownership checks, indexed projection and
structured revisions. Imported UUIDs, slugs and API responses remain unchanged. The
adapter blocks direct SCF field writes from creating unvalidated duplicate metadata.
Disabling SCF restores the earlier Events sidebar without a reverse data migration.
Gutenberg and legacy metabox saves use separate requests; a save can produce two
revisions, with the final revision containing both content and structured fields.

Native post lists now offer Upcoming/ongoing, Past, Missing dates, Needs review and
Publicly listed presets where applicable. Editors can save up to 12 filter combinations
per content type in their own user metadata. Directory has its own menu for organizations
and venues. These are core WordPress tables with added filters, not a complete DataViews
or Admin Columns Pro replacement; advanced inline/bulk editing is still pending.

The free media organizer is active, but the 198 backed-up files have not been imported
as attachments. The cover picker uses the native Media Library while preserving URL-based
frontend fields. Attachment-ID migration, gallery attachment selection, R2 bucket/domain
choice, offload credentials and upload/delete/retry checks remain separate work. Do not
activate offloading or delete source files until those choices and migration checks pass.
Frontend Superforms and the current public design were not replaced by a forms plugin.

Reproduce the plugin installation with `./dev plugins`; it checks the local environment
and URL, pins versions, and refuses to overwrite an unexpected installed version.
No premium plugin, telemetry opt-in or production change was made for this milestone.

A pre-plugin local MariaDB backup is outside Git at
`/Users/hayden/dev/knowledgebasket-local-before-scf-q15Pzr/wordpress.sql` (file mode 0600,
directory mode 0700). Treat it as private because it includes local account hashes.

Remaining admin work includes applying the approved Events pattern to the other six
content types, richer table bulk/inline editing, attachment migration, frontend previews,
and end-to-end submission/account acceptance. Plugin installation does not complete
those workflows or the migration gates below.

## Gutenberg homepage milestone (2026-09-28)

WordPress now owns an optional homepage composition, rendered by the existing Svelte
components. The local starter is **draft 1232**, available at
<https://knowledgebasket-cms.local/wp-admin/post.php?post=1232&action=edit>.
It is not published. In WordPress mode, an unpublished or absent homepage keeps the
existing default homepage; a published composition replaces it.

Use **Knowledge Basket → Homepage** to edit the singleton homepage. The first block
must be its hero. Editors can then reorder the other sections and add:

- A hero with title, description, eyebrow, Media Library image, statistics toggle and
  a choice of four existing site palettes.
- Event and funding collections with headings, descriptions, search text, upcoming-only
  and featured-only filters, cards/list layout, and a limit of 1–12 records.
- Organization spotlights selected from public organizations. Concealed organizations
  are omitted from the Svelte result; the preview explains missing selections.
- Core paragraphs, headings, lists, quotes and images. Unsupported blocks and arbitrary
  block styling are rejected on save and on public reads.

The starter funding section selects featured records. Empty collections and unselected
organization spotlights stay hidden on the public page and show an explanation in preview.

The editor's homepage preview action saves an autosave, then opens the Svelte frontend
through the existing WordPress login handoff. Preview requires an active editor session
and permission to edit the homepage. It uses the current editor's autosave, sends no
session credential to browser JavaScript, and returns private, uncached responses.
Publishing, unpublishing and revision restoration use native WordPress workflows.

The frontend must be running at <https://knowledgebasket.local> for preview. Start it
with `./dev` from this checkout. No frontend server was started for this milestone.

This first integration provides homepage composition and existing palette choices.
It does not synchronize `theme.json`, Global Styles, Site Editor templates, navigation,
or arbitrary plugin blocks into Svelte. Listing-description block restrictions remain
in place. Wider site controls and content previews remain separate migration work.

Verification for this milestone:

- Five focused frontend tests passed for schema bounds, sanitization, signed preview,
  denied sessions, unavailable WordPress, collection filtering and hidden relationships.
- The local WordPress homepage smoke passed for native REST permissions, signed preview,
  autosave isolation, publish/unpublish, block validation and revision restoration.
  Temporary fixture records, sessions and configuration were removed or restored.
- `pnpm check` stopped before type checking: the package runner selected Node 26 while
  this project requires Node 24, despite invocation through `mise exec node@24.18.1`.
  It was not retried. Type checking and browser acceptance for this milestone remain
  outstanding; earlier verification above does not cover these new files.
- No production change, deployment or publication was made.

A local MariaDB backup taken before the homepage fixtures and starter draft is outside
Git at `/Users/hayden/dev/knowledgebasket-before-homepage-zzQtj1/wordpress.sql`
(directory mode 0700, file mode 0600). It contains private local account data.

### Visual editor and local image repair (2026-09-28)

Homepage blocks now show the site's hero treatment, fonts, palette choices, search
placement, and cards populated from the public event, funding and organization APIs.
Headings remain editable directly on the canvas. List View opens with the homepage;
its drag handles and the native block mover arrows reorder sections. The block toolbar
also offers **Reorder sections** and **Refresh listings**. Keep the hero first.
The hero has a visible image replacement action. Editor previews report unavailable
images and empty collections. **Homepage editing → Preview homepage** still opens the
actual Svelte rendering before publication.

The preview CSS follows the existing Svelte components; it is not a shared rendering
engine. Small differences remain, including the hero's decorative weave and some card
badges. The editor uses the same Adobe Fonts stylesheet as the public site. On another
deployment, configure `KB_PUBLIC_ASSET_BASE_URL` for the editor if public media is served
from somewhere other than the frontend's `/media` path.

The missing local image files have been restored from the private media backup into
ignored `static/media/`: 157 images, with each file checked against its recorded SHA-256.
The 41 PDF objects were excluded. The backup, database files and original editorial URLs
were not altered. These are local served assets, not WordPress Media Library attachments.
The restore command refuses a different public origin, unsafe paths, symlinks, checksum
mismatches and overwriting differing files:

```sh
"$(mise where node@24.18.1)/bin/node" --env-file=.env scripts/restore-local-media.mjs /Users/hayden/dev/knowledgebasket-backup-20260926-CXBATV
```

The homepage and representative restored event/landscape images returned HTTP 200.
After the local logo mapping, all 13 media URLs used by the current homepage resolve
to restored files, with no remaining `/uploads/` image URLs in its rendered HTML.
The four job logos initially requested the legacy `/uploads/` route, which returned
503 because the migration guard intentionally closes it. Local logo rendering now
uses the configured `/media/` base directly; the guard and production object-storage
reader are unchanged. The failed legacy requests were not retried. Organization
spotlights also use the existing image URL normalizer.
The updated homepage returned HTTP 200 and the new editor script is served successfully.
The two editor scripts passed a syntax check. The editor uses WordPress's native
[List View action](https://developer.wordpress.org/block-editor/reference-guides/data/data-core-editor/#setislistviewopened)
and [block editor stylesheets](https://developer.wordpress.org/block-editor/how-to-guides/enqueueing-assets-in-the-editor/).
Browser interaction and visual comparison remain unverified for this update.

### Shared Svelte hero in Gutenberg (2026-09-28)

The homepage hero now uses `HeroView.svelte` in both the public frontend and Gutenberg.
`KbHero.svelte` preserves its existing props for the other public listing pages. The
homepage also shares its counts and decorative weave components. Responsive image
URLs come from the same landscape manifest and resolver in both environments.

Gutenberg mounts the Svelte component inside its native block wrapper. React portals
place native `RichText` fields into stable Svelte-owned targets, preserving Gutenberg's
editor context. Text changes call `setAttributes`; sidebar changes update reactive
Svelte props. WordPress still owns content, undo history, drafts, revisions, media
selection and publication. The adapter unmounts the Svelte component when the block
is removed. Heading and introduction controls are also available in the sidebar.

The isolated bundle includes Svelte and the shared components. Its styles use tokens
extracted from `src/lib/theme/theme.css`, scoped to the hero wrapper. It does not load
the site's global stylesheet, SvelteKit runtime or environment files into WordPress.
The generated JavaScript and CSS in `infra/wordpress/build/` are plugin assets and
must accompany the plugin. Rebuild them after changing shared hero components or
theme tokens, then reload the WordPress editor:

```sh
pnpm build:wordpress-editor
# Direct Node 24 invocation when the package runner selects another Node version:
"$(mise where node@24.18.1)/bin/node" scripts/build-wordpress-editor.mjs
```

This milestone converts the hero only. Search placement and event, funding and
organization sections retain their existing React editor views. Global Styles and
arbitrary plugin blocks are not mapped into Svelte by this change.

Validation: the isolated bundle compiled successfully. The editor scripts passed
JavaScript parsing. A bounded HTTP check confirmed that the homepage renders the
shared hero, WordPress serves byte-matching bundle/CSS/adapter files, and the homepage
API responds. No content was saved or published. Browser interaction, pixel matching
and full typechecking were not run. The Svelte MCP autofixer was unavailable.
GitNexus could not resolve the Svelte symbols; their callers were reviewed directly.
Its whole-checkout change report includes the earlier backend migration and reports
critical risk across that accumulated work, not an isolated risk score for this hero.

Browser acceptance still needs to cover editing each text field, undo/redo, sidebar
updates without losing the caret, changing/removing an image, toggling counts,
saving/reloading a draft, and comparing the saved preview at the same viewport width.
The bridge uses Svelte's [mount/unmount API](https://svelte.dev/docs/svelte/imperative-component-api)
and WordPress's [native RichText](https://developer.wordpress.org/block-editor/reference-guides/richtext/).

## Content rehearsal boundary

### Homepage layout controls (2026-09-28)

The hero inspector now separates text/palette, background image, decorative pattern,
and live statistics into native WordPress panels. The image uses WordPress's
[FocalPointPicker](https://developer.wordpress.org/block-editor/reference-guides/components/focal-point-picker/)
to set its crop position. Editors can adjust the color overlay and the pattern's
horizontal position, vertical offset, scale, and opacity, or hide the pattern.
Reset actions restore the original presentation. These attributes feed the shared
Svelte hero in the editor and frontend.

Statistics use WordPress's
[FormTokenField](https://developer.wordpress.org/block-editor/reference-guides/components/form-token-field/).
Removing or adding a known tag hides or shows its live public count. The token order
sets the display order. Removing all tags removes the statistics row. The visibility
toggle retains the selection. Palette, listing layout, search width and background
use [CustomSelectControl](https://developer.wordpress.org/block-editor/reference-guides/components/custom-select-control/)
instead of browser-native select menus; organization search retains ComboboxControl.

`kb/homepage-search` is a separate movable, removable block. It has an optional heading,
optional helper text, placeholder, three widths, and muted/page backgrounds. The public
`HomepageSearch.svelte` component wraps the existing functional search. Its editor view
shows the configured presentation; executing search remains a frontend interaction.
Only one search block is accepted in a composition.

Existing hero blocks default to the attached search for compatibility. In the hero's
**Search block** panel, **Separate search block** replaces the hero with the same
attributes plus an independent search block in one Gutenberg replacement action.
If a search block already exists, it is reused. After conversion, deleting search
keeps it removed. New starter layouts use separate search immediately. No existing
post or revision was rewritten by this implementation.

Six focused frontend homepage tests passed, including positions, pattern bounds,
selected-stat order and validation, empty statistics and duplicate search rejection.
The Svelte editor bundle rebuilt successfully. Editor JavaScript parsing and bounded
HTTP checks passed for the homepage, homepage API and updated editor assets.
The read-only WordPress controls smoke command exited zero but did not emit its
expected success marker, so its assertions are not counted as verified. It was not
retried. Browser interaction and full typechecking remain unverified.

The PHP smoke file is `infra/wordpress/tests/homepage-controls-smoke.php`; it tests
legacy defaults and the new schema without saving editorial content. Browser follow-up
should cover focal-point dragging, pattern changes, token removal/addition, custom
dropdown keyboard interaction, separating search with undo/redo, and saving/reloading
the resulting draft. Publication still requires an explicit editorial action.

### Shared design and mixed collections (2026-09-28)

Knowledge Basket now has a small block theme, registered from the backend plugin's
`themes/knowledge-basket` directory. The local installation uses it instead of
Twenty Twenty-Five. The former theme remains installed. Public routes still render
in Svelte; changing WordPress templates does not change those routes.

Open **Knowledge Basket → Design** to edit the shared color roles, body and heading
fonts, font sizes, collection spacing, card radius and shadow. These values are saved
in the native Global Styles record, retaining WordPress revisions. The **Styles &
Font Library** link opens native palette and typography settings plus font upload and
installation. Reload open homepage editors after saving global design changes.

The public `/kb/v1/design` contract exposes bounded design values. The Svelte adapter
maps them to the site's semantic variables and the shared Gutenberg components.
Arbitrary CSS is not relayed. Local Font Library files can be served through the
frontend's registered-font proxy to avoid cross-origin font failures. Its allowlist
requires the configured CMS origin, the font upload directory, a supported extension,
no redirects and a 10 MiB response limit. Font upload/install itself was not exercised
in this milestone. The native Font Library UI and supported font-source validation
were checked.

The new **Collection** block combines events, jobs and funding. Choose Automatic,
Handpicked, or Pinned + automatic. Pick records through a paginated native WordPress
modal. Selected records are child blocks, so List View ordering, keyboard movers,
Undo/Redo and revisions use Gutenberg's normal behavior. The website resolves those
references against current public records. Draft, private, unlisted and hidden-parent
records are excluded. Automatic filters apply before the limit; pins retain their
order, deduplicate automatic results and share the optional expiry filter.

Collection layouts are Grid, Compact rows, Featured lead, Image + text, and Image
tiles. Content, Layout and Style panels expose columns, density, background roles,
image crop, and optional images, excerpts, dates and organization names. The editor
and frontend share `CollectionView.svelte`, including failed-image handling and the
legacy media URL resolver. Existing Events/Funding blocks remain valid. Their toolbar
has **Convert to flexible Collection**, preserving the previous query and display
settings in one undoable change. Existing homepage content was not converted automatically.

The local upgrade indexed 136 existing event, job and funding records for server-side
date, expiry and featured queries. Unindexed records fail closed in new collection
queries. The idempotent local upgrade is available for other local installations:

```sh
./dev design
```

It switches the local theme and backfills derived collection metadata in batches of
100. It does not reset records or replace the homepage. Metadata follows future saves,
imports and revision restores through the existing `_kb_data` hooks. Build the shared
editor asset after changing its Svelte components:

```sh
pnpm build:wordpress-editor
```

Verification: 14 focused TypeScript tests passed across homepage boundaries, token
sanitization, card decoding, browser defaults, font URL validation and rehearsal
routing. The local PHP collection smoke passed ordering, pin deduplication, expiry,
draft/private/unlisted/parent visibility, bounds and nested serialization. The editor
bundle built with Node 24. Browser checks covered choosing records, reordering,
Undo/Redo, save/reload, a mixed collection in the signed Svelte draft preview, native
Styles/Font Library access, and saved color propagation after frontend hydration.
Temporary acceptance content and color changes were restored; homepage 1232 remains
a draft. The search component's JSON import was moved to browser-safe defaults to
avoid a local Vite request blocked by the rehearsal guard.

This is a shared token foundation, not complete conversion of every legacy component.
Older cards still contain fixed colors, spacing and fonts. Per-block Styles, custom
CSS, template edits and every native theme.json setting are not mirrored to Svelte.
The new Collection and shared hero use the supported tokens. A full application check,
mobile layout sweep, and production migration acceptance were not run. Svelte MCP was
unavailable. GitNexus reported 412 affected processes at critical risk across the
whole dirty checkout, including the earlier auth/content migration; that report does
not isolate this milestone.

Local verification used `./dev`, Vite PID 90234 on loopback 5175 and the existing
`knowledgebasket-local` Docker stack, from `/Users/hayden/dev/knowledgebasket.org`.
Canonical URLs are `https://knowledgebasket.local` and
`https://knowledgebasket-cms.local`. Task-started services are stopped at handoff per
the local workflow rule. Run `./dev` to reopen them with the saved data intact.

### Managed event metadata (2026-09-27)

Events now have one managed type selector, plus multi-select audiences and topics and
a single region. Use **Knowledge Basket → Event options** to manage the native WordPress
taxonomies. Editors can add, rename, organize and retire options; ordinary submitters
can select existing options but cannot manage the vocabulary. Hard deletion is disabled
in the admin. Explicit reassignment moves current event selections and retires the old
option, preserving historical revisions. It is per-record, not a whole-site transaction;
an interrupted operation reports completed records and can be retried.

Assignments use term IDs in revisioned `_kb_data`: `eventTypeIds`, `audienceIds`,
`topicIds`, and `regionIds`. Native term relationships are a derived projection, rebuilt
on saves and revision restores. Do not assign terms independently through another plugin
or `wp_set_object_terms`; use the validated event metadata path. Public reads resolve
current labels, keeping `type`, `types`, `audience`, `tags` and `region` compatible.
`audiences` and `typeGroups` carry multi-value classifications to the frontend.
The `/kb/v1/event-options` endpoint exposes vocabulary definitions, not private records
or usage counts. Events browse filters and WordPress-mode fallback search use these
classifications. Production Meilisearch synchronization remains a separate migration gate.

The editor retains Gutenberg and existing SCF tabs, with full field names and conditional
controls. Hosting organization and venue selectors use directory records. Venue details
are inherited publicly only from a public venue, unless the event explicitly overrides
them. Existing manual details remain stored. All-day date inputs convert to UTC using
the selected event timezone, with an inclusive end date. Price display selects description,
range, or ticket options; ticket options derive their public range. Switching modes keeps
the inactive values. Turning registration off hides its public details without deleting
the saved fields. Changed date ranges, coordinates, capacity and prices are validated.

The explicit local-only backfill is:

```sh
docker compose -f infra/local/compose.yml run --rm --no-deps wp wp eval-file wp-content/plugins/knowledge-basket/migrate-event-choices.php
```

It migrated 86 local events, retaining original fields in place and in protected backup
metadata, plus pre-migration revisions. A second run changed zero events. No similar
labels were automatically merged or split. Festival retains both of its existing filter
groups. Composite labels and variants such as CA/California remain for editorial review.
Future legacy imports need the explicit backfill before editing these new fields; this
script does not run automatically in production. A private pre-change SQL backup is at
`/Users/hayden/dev/knowledgebasket-before-event-choices-L6OMRR/wordpress.sql` (0600).

Verification includes focused PHP tests for round-tripping, stable term IDs, renaming,
retirement, reassignment, revision restore, all-day/timed transitions and private venue
handling; frontend tests cover dynamic groups, precise child selection, audiences,
transport validation and search facets. Native WordPress menu/editor and public event
filter interactions were checked in Chrome. No production cutover or paid plugin was used.

The broader native REST test caught SCF 6.9.5 clearing an earlier access denial in its
REST initialization filter. The Knowledge Basket access gate now runs after that
initializer. Anonymous native collections return 401; the owner/staff/privacy and
submission/review checks pass with SCF active. All 86 imported events also pass a
read-only full-editor load/save preparation check. The focused frontend set has 17
passing tests; the pinned Node 24 Svelte check has zero errors or warnings. Svelte MCP
autofixer was unavailable in this session, so verification used the installed checker
and Chrome instead. The whole dirty-worktree GitNexus report remains critical because
it includes the earlier, uncommitted backend/auth migration as well as this change.

`CONTENT_PROVIDER=wordpress` and `AUTH_PROVIDER=wordpress` are now enabled locally.
The frontend reads WordPress content. Its local Postgres content remains empty and is
not the editorial source of truth.

The `CONTENT_PROVIDER=wordpress` adapter is limited to local public browsing
at `https://knowledgebasket.local`. The hook refuses production use, sends legacy
admin GETs, account/profile/submission pages and five content submit links to WordPress.
Native WordPress handles submission writes; unfinished account/feed/job routes and legacy
frontend mutations remain blocked. Organization and venue public pages are allowed.
This is not a production cutover switch.

WordPress content mode disables legacy Meilisearch reads and uses public WordPress
collections for fallback search. Related events also use the public API. This prevents
stale index documents and Postgres rows from exposing withdrawn WordPress content.
Search is capped at 10,000 records per compatibility collection; production needs
paginated WordPress-backed indexing and retrieval, not this rehearsal fallback.

## Authentication milestone

With `AUTH_PROVIDER=wordpress`, authentication goes through native WordPress login,
registration and password recovery. The public account URLs remain the same but currently
redirect to WordPress's account screens. Public browsing is not redesigned.

The frontend uses a one-use, 60-second authorization code bound to a browser state cookie
and a SHA-256 verifier challenge. WordPress supplies its own revocable session cookie.
The application stores that value only in a Secure, HttpOnly, host-only cookie and verifies
it server-to-server. No passwords, service credentials or session tokens reach browser JavaScript.
This is a site-specific handoff, not a general OAuth/OIDC server.

Better Auth routes are disabled in WordPress mode. Legacy provider code and tables remain
for rollback and explicit data migration. Never run both providers for the same user population.

During transition, a minimal identity row remains in Postgres to satisfy existing foreign
keys. WordPress owns credentials and roles. New identity IDs are namespaced by site and
WordPress user ID. Existing accounts require an explicit, reviewed ID mapping. Matching
email addresses never automatically links accounts. Existing password hashes and sessions
are not imported. Plan a password-reset/activation flow and migrate account data before cutover.

## Remaining cutover gates

- Review the 15 newly created organization mappings before making their listings public.
- Account identity mapping, activation/reset policy and account-data migration, preserving
  existing IDs and checking counts and foreign keys. Never match accounts by email alone.
- Finish bespoke rejected/cancelled/closed status controls and member amendment workflows.
- Replace remaining content queries and mutations, moderation and source-processing services.
- Move favorites, follows, claims, memberships, calendars and notification settings.
- Move search indexing and media management; test publish/unpublish, retries and deletion.
- Migrate settings, taxonomy, lists, redirects and ingestion history/configuration.
- Configure real mail, login abuse protection, MFA/social-login plugins and trusted proxy settings.
- Complete browser acceptance, account deletion/export and whole-application security review.
- Full staging rehearsal, live URL/relationship comparisons, rollback plan and explicit
  deployment authorization. The verified backup does not by itself satisfy these gates.

## Retired frontend recovery

The rejected frontend, its UI/token packages, and the older embedded site checkout
were moved to `/Users/hayden/dev/knowledge-basket-retired-2026-09-26`. Its README lists
the original locations and recovery steps. The original Git index and database
volumes were preserved; nothing was permanently deleted. The old root now has a
launcher that forwards local development commands to this checkout.

The migration is not complete. Keep Postgres and the legacy code until the remaining
application workflows have moved and the complete rehearsal passes.
