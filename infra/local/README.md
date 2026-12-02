# Local WordPress migration workspace

Run from `/Users/hayden/dev/knowledgebasket.org`, not the rejected rewrite at
`/Users/hayden/dev/knowledge-basket`.

Prerequisites: Docker/OrbStack, mise Node 24.18.1, Portless with trusted local HTTPS.
Install the runtime with `mise install node@24.18.1` if it is missing.

```sh
./dev setup
./dev
```

For an existing workspace, `./dev plugins` installs the pinned free plugin set without
rerunning database setup. It starts only WordPress, MariaDB and the local mail catcher.
It refuses non-local WordPress URLs/environments and will not overwrite a different
installed plugin version. Review version changes before updating the pins in
`infra/local/install-plugins.sh`.

- Secure Custom Fields 6.9.5: active; tabbed Events fields in Gutenberg.
- Media Library Organizer 2.1.4: active; media categories in the native library.
- Advanced Media Offloader 4.5.2: installed, not activated or connected to R2.

The installer does not change an existing offloader activation/configuration. New
installs leave it inactive. No paid plugin license or cloud account is required for
the local editor. R2 storage itself is a separately billed service.

- Frontend: https://knowledgebasket.local
- WordPress: https://knowledgebasket-cms.local/wp-admin/
- Local email: https://knowledgebasket-mail.local
- Local admin: `kbadmin`, password `local-kb-admin-change-me`. Local only.

Use Ctrl-C to stop the frontend. `./dev stop` stops this workspace's containers
without deleting any volumes. Setup refuses databases other than the dedicated
loopback database on port 55432. It never imports production data.
Setup copies `infra/local/env.example` to `.env` only when `.env` is absent. It does
not overwrite existing settings or automatically approve destructive schema changes.

This is an incremental migration. WordPress authentication and local public content
reads are enabled. WordPress holds 317 imported editorial records, including 15
owner-approved draft organizations for Red Pages. Temporary Postgres still supports
unmigrated application features and identity references; it is not the current local
editorial source. Production accounts were not imported. The 157 backed-up images
are now restored in ignored `static/media/`; PDF files remain in the private backup.
Local logo rendering uses `/media/` directly during development. These files
have not been imported as WordPress Media Library attachments.
See `docs/WORDPRESS-MIGRATION.md` for the backup, verification and remaining cutover gates.

Edit the homepage at **Knowledge Basket → Homepage**. The canvas shows live public
listings and the site's hero, fonts and colors. Drag sections in List View or use the
native mover arrows; keep the hero first. **Homepage editing → Preview homepage**
opens the Svelte preview. A draft does not replace the public homepage until published.

Do not enable `CONTENT_PROVIDER=wordpress` expecting a finished backend. It is a local
read-only rehearsal adapter that blocks unfinished writes, account features and jobs.
The original organizations and venues are published locally; only the 15 placeholder
organizations and their dependent Red Pages listings remain hidden pending review.

The local `.env` is ignored by Git. Do not reuse the example credentials in production.

The frontend runs from this checkout on loopback port 5175. WordPress uses port 8089,
Mailpit uses 58025, and temporary Postgres uses 55432. Check `portless list` and reuse
existing listeners before starting another frontend. `./dev stop` preserves database
volumes. Private backups remain outside the checkout.

Open the Events editor in a normal browser. Chrome's writing canvas and joint
Gutenberg/SCF draft save were verified. Codex's in-app browser currently aborts the
Gutenberg blob iframe; the editor shows a warning rather than bypassing browser security.

Focused verification, using the pinned Node runtime:

```sh
node --use-system-ca --env-file=.env scripts/wordpress-auth-smoke.mjs
node --use-system-ca --env-file=.env scripts/wordpress-auth-lifecycle.mjs
pnpm exec vitest run tests/wordpress-protocol.test.ts tests/wordpress-content.test.ts tests/wordpress-rehearsal.test.ts --maxWorkers=1
pnpm check
docker compose -f infra/local/compose.yml run --rm --no-deps wp wp eval-file /var/www/html/wp-content/plugins/knowledge-basket/tests/content-smoke.php
docker compose -f infra/local/compose.yml run --rm --no-deps wp wp eval-file /var/www/html/wp-content/plugins/knowledge-basket/tests/editor-smoke.php
docker compose -f infra/local/compose.yml run --rm --no-deps wp wp eval-file /var/www/html/wp-content/plugins/knowledge-basket/tests/scf-smoke.php
```

The smoke scripts create and remove disposable local fixtures. They refuse production
origins/databases. Mailpit captures their email locally.
