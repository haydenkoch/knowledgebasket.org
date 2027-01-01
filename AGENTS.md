# Knowledge Basket

SvelteKit and TypeScript, using Node 24 and pnpm 10. See [the README](README.md) for setup, checks and deployment.

The web and ingestion Workers share Neon PostgreSQL. Public search is a database query. Put shipped assets in `public/` and serve uploads through the private R2 binding. Staging uses sample data and has ingestion paused.

Ship schema changes as [reviewed migrations](docs/DATABASE_MIGRATIONS.md).
Run `pnpm db:migrate` with the direct Neon connection before releasing the Workers. Use `pnpm db:push` only on disposable local databases.

## Merging

Merging to `main` changes the live site, so ask Hayden before every merge, push to `main`, Railway change or change to the live database. That includes turning on auto-merge, which counts as merging. Work on branches and pull requests freely: when a PR's checks are green and it has been reviewed, ask on a question card with before and after pictures. After a yes, merge with `gh pr merge --squash`. Never use `--admin`, and never ask another agent to.
