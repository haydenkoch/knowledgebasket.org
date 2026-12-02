# Knowledge Basket on Rack01

The active development copy is `/home/hayden/project` in Coder workspace `knowledgebasket`, VM261 on pve2. The Mac checkout and OrbStack volumes are retained for recovery. Keep one copy active at a time.

## Open the project

- [Coder workspace](https://coder.rack01.lab.haydenkoch.com/@hayden/knowledgebasket)
- [T3 Code](https://t3--knowledgebasket--hayden.apps.rack01.lab.haydenkoch.com/)
- [App preview](https://preview--knowledgebasket--hayden.apps.rack01.lab.haydenkoch.com/)
- [WordPress admin](https://cms--knowledgebasket--hayden.apps.rack01.lab.haydenkoch.com/wp-admin/)
- [Browser editor](https://editor--knowledgebasket--hayden.apps.rack01.lab.haydenkoch.com/)
- [Development email](https://mail--knowledgebasket--hayden.apps.rack01.lab.haydenkoch.com/)

Connect to the Personal Tailscale network when away. Start the workspace in Coder. The local T3 app has an SSH environment named `dev261`; select its **Knowledge Basket Rack** project. The Mac SSH alias is `rack01-knowledgebasket`.

Local T3 conversations stay on the Mac. Continue remote work in a new conversation using this file and `docs/WORDPRESS-MIGRATION.md`. The remote checkout includes the original uncommitted and untracked work.

## Run and manage

The containers and development frontend start automatically with the VM. From the checkout:

```sh
infra/rack/dev status
infra/rack/dev restart
infra/rack/dev logs
infra/rack/dev wp plugin list
mise exec -- pnpm <command>
```

`infra/rack/dev stop` stops the application. `infra/rack/dev start` resumes it. Stop the whole workspace in Coder to release VM resources while keeping its disk.

Use Node **24.18.1** and pnpm **10.32.1**. Do not run the Mac `./dev setup` on the rack, reset databases, or reimport content for routine startup. The rack service files are maintained in the Home Mini Rack repository under `deployment/knowledgebasket`.

Application settings are in the ignored `.env`. Container credentials are in `~/.config/knowledgebasket/services.env`, mode 0600. Agent service credentials are separate in `~/.config/rack01/project.env`. Codex, Claude Max and GitHub have their own enrolled logins. Hindsight uses this workspace's private memory tenant and the managed prompt hooks.

GitNexus uses the project-local MCP configuration for both clients. Claude also has a local registration scoped to this checkout, which takes precedence over the shared-file approval prompt. Use `list_repos` to select the registered checkout rather than assuming an index name. Rebuild the ignored index when needed with `npx gitnexus@1.6.12 analyze --skip-agents-md --skip-skills`.

## Services and boundaries

The VM has 3 vCPU, 6 GiB RAM and a 40 GiB disk. It runs the Svelte development server, WordPress PHP 8.3, MariaDB 11.4, PostgreSQL 17, Meilisearch 1.13 and Mailpit. Application ports bind to loopback and are reached through owner-only Coder links. WordPress callbacks use an internal Docker bridge relay. Portless aliases are available inside the VM; use Coder URLs from your laptop or phone.

The frontend has a 2.5 GiB memory limit and a 768 MiB Go GC target for dependency compilation. Docker logs are rotated and build cache collection is enabled by the workspace profile. Neither stopping Coder nor stopping Compose removes volumes. Use `rack storage` to inspect usage before cleaning anything.

## Migration evidence and remaining application work

September 28, 2026: source archives passed SHA-256 verification. All 58 PostgreSQL/MariaDB table counts matched before URL adaptation, including 900 WordPress posts and 1,463 metadata rows. Ignored `static/media` files and the WordPress filesystem were copied. The only application-code adaptation added the exact private rack hostname to the development rehearsal guard and directed admin links to its paired CMS hostname. Four focused boundary tests passed. `static/uploads` points to the restored `media` directory for existing legacy image URLs.

Verified in the browser: signed-in frontend, homepage content and images, search results, WordPress admin, and the existing Gutenberg homepage draft. A test email reached the local Mailpit inbox. No editorial content was published during migration.

The existing WordPress migration is still in development. Search intentionally uses compatibility mode while WordPress is the content provider, and its readiness banner remains. Legacy application writes remain blocked. R2 and Neon were not provisioned as part of this move. The public production site was not changed.
