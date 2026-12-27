# Knowledge Basket

Knowledge Basket is a SvelteKit product that brings together five public "coils":

- Events
- Funding
- Red Pages
- Jobs
- Toolbox

## Hosting

| Component                               | Responsibility                                                            |
| --------------------------------------- | ------------------------------------------------------------------------- |
| [Web Worker](wrangler.jsonc)            | SvelteKit pages, authentication, admin actions, API and static assets     |
| [Ingestion Worker](ingestion/worker.ts) | Private admin calls, scheduled imports, optional expiry and review emails |
| Neon PostgreSQL                         | Application data, search, moderation, import history and locks            |
| Private Cloudflare R2                   | Uploaded media and documents streamed through `/uploads/*`                |

Cloudflare Email Service delivers transactional messages. Search reads published, listed rows on demand. Publishing and moderation take effect in the same database transaction as the edit. No search server, synchronization job or public scheduling endpoint is required.

## Staging

The [public staging site](https://knowledgebasket-staging.ourindigenousfutures.workers.dev) uses the **Knowledge Basket Staging** Neon project, branch `staging`, database `knowledgebasket_staging`. Use synthetic data only. The web Worker sends `X-Robots-Tag: noindex, nofollow`. Anyone with the URL can still visit it.

Use the Cloudflare account that manages `knowledgebasket.org`. Apply any pending [reviewed migrations](docs/DATABASE_MIGRATIONS.md) using the staging project's direct connection. Then run `pnpm deploy:staging` to build the site, update the private ingestion Worker first, and publish the web Worker. Check [staging health](https://knowledgebasket-staging.ourindigenousfutures.workers.dev/api/health) and search for a sample listing. The deploy command preserves existing Worker secrets and does not migrate or reseed the database.

Both Workers need their own staging `DATABASE_URL` with TLS. Use the pooled endpoint for web and the direct endpoint for ingestion. Set a staging-only `BETTER_AUTH_SECRET` on web. Use `--env staging` with all Wrangler commands targeting these Workers. The private `knowledgebasket-uploads-staging` bucket serves public site assets through `/uploads/`.

Scheduled imports, preview URLs and outgoing mail are disabled in staging. Wrangler's warning about the omitted email binding is expected. Email verification and password resets require an email binding and verified sender before they can be tested.

## Local development

Use Node 24 and pnpm 10. Set `DATABASE_URL` to a disposable PostgreSQL database, `ORIGIN` to the local site URL, `PUBLIC_ASSET_BASE_URL` to that URL plus `/uploads`, and `BETTER_AUTH_SECRET` to a local random value of at least 32 characters. Use a local SMTP catcher for development mail.

```sh
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm db:seed:ci
pnpm dev
```

Only run the fixture seed on an empty development database. For ingestion work, run `pnpm dev:ingestion` in a second terminal. Set its Wrangler development variables separately, including a direct connection to the same local database. Ordinary browsing and search don't run imports. Vite uses local emulated bindings. Only files in `public/` ship as static assets. Leave local media collections in `static/` for the optional import scripts.

## Verification

```sh
pnpm check
pnpm lint
pnpm test
pnpm check:deploy
```

While working, run only the test files that cover your change, such as `pnpm test tests/url-safety.test.ts`. Run the full set once before you finish.

The deployment check builds SvelteKit and dry-runs both Workers. Run `pnpm test:e2e` with Chrome installed for browser checks. Use [the production runbook](docs/PRODUCTION_RUNBOOK.md) for credentials, cutover, deployment order and rollback. See [database migrations](docs/DATABASE_MIGRATIONS.md), [source operations](docs/SOURCE_OPS_HANDOFF.md) and [the documentation map](docs/README.md).

## Where to work

- Site and admin routes live in `src/routes/` and shared components in `src/lib/components/`.
- [Search](src/lib/server/search-postgres.ts) and [database access](src/lib/server/db/index.ts) use Drizzle and PostgreSQL.
- [The private entry point](ingestion/worker.ts) runs the [source adapters and pipeline](src/lib/server/ingestion/). Web actions use a service binding. Source status reads stay on the web side.
- Maintenance scripts run on demand with Node. They are excluded from the deployed Workers.

## Short-Term Direction

The current implementation direction is:

1. Stabilize the existing product.
2. Preserve the public left-rail browse/filter layout and improve its ergonomics, responsiveness, and product polish.
3. Keep shadcn-svelte as the primary UI foundation, but preserve the current public header look and feel rather than redesigning it while swapping primitives underneath.
4. Standardize public/admin patterns instead of rewriting from scratch.
5. Build out non-event moderation and admin tooling to match the now-live public submission flows.

### Public shell notes

- Desktop main navigation should keep the current KB header styling and information density.
- Under the hood, desktop primary nav can use shadcn-svelte `navigation-menu` patterns, but it should not read like a visual redesign.
- Mobile main navigation should use a sidebar-style overlay, not a filter drawer or generic sheet pattern.
- Public browse filters should stay in the left rail on desktop.
- On mobile, browse search should stay exposed in-page while deeper result filters open from a bottom drawer.
