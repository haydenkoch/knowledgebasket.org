# Knowledge Basket

SvelteKit and TypeScript, using Node 24 and pnpm 10. See [the README](README.md) for setup, checks and deployment.

The web and ingestion Workers share Neon PostgreSQL. Public search is a database query. Put shipped assets in `public/` and serve uploads through the private R2 binding. Staging uses sample data and has ingestion paused.

Ship schema changes as [reviewed migrations](docs/DATABASE_MIGRATIONS.md).
Run `pnpm db:migrate` with the direct Neon connection before releasing the Workers. Use `pnpm db:push` only on disposable local databases.

## Merging

`main` needs green checks but no review, so owner PRs can merge with `gh pr merge --auto --squash`. Use `--auto` only on a PR that Hayden's account opened from a branch in this repository and that changes none of `drizzle/`, migration files, `wrangler.jsonc`, `wrangler.ingestion.jsonc` or `.github/workflows/`. A PR that touches any of those can change production data or deploys: report it as ready and leave the merge to Hayden. Before pushing a change to any of those paths onto a PR that has auto-merge on, run `gh pr merge <number> --disable-auto`, because a later push does not turn auto-merge off. Never use `--admin`, and never ask another agent to: a lead or PM agent reports such a PR as "ready, awaiting merge" or uses `--auto` where this section allows it.
