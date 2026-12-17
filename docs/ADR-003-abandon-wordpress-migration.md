# ADR-003: Abandon the WordPress Migration

## Status

Accepted

## Context

An uncommitted migration in the working tree would have moved accounts,
content and admin into WordPress, leaving SvelteKit as the public front end and
Postgres as temporary storage. The December 2026 audit (`docs/audit/SUMMARY.md`,
PROD-D1) found it far from parity: ten cutover gates were open, the plugin's
REST gate could be bypassed by changing case (SEC-20), signed-in requests would
make a WordPress round trip and fail closed site-wide (BE-02, SEC-16), and the
sitemap, `robots.txt` and OG images returned 503 in WordPress mode (PROD-25).

Meanwhile the live Postgres stack had problems of its own that the migration
was not going to fix soon: public reads leaked admin fields, expired jobs and
funding stayed listed as open, and the ingestion pipeline needed more care than
it was getting.

## Decision

Stop the WordPress migration. Postgres stays the source of truth (ADR-001
stands), and SvelteKit keeps owning accounts, admin and content.

The in-flight work is preserved on the `archive/wordpress-migration` branch
(`86665a7`) and is not merged.

Effort moves to the content pipeline: scheduled ingestion that runs reliably,
trust-based auto-publishing with a review queue for new and changed items,
provider-agnostic AI review, and automatic expiry of stale listings.

## Consequences

- No `CONTENT_PROVIDER` or `AUTH_PROVIDER` switch ships. The WordPress cutover
  findings in the audit (SEC-20, BE-02, SEC-16, SRCH-15, PROD-25) no longer apply.
- Editors keep using `/admin`. Tooling gaps they hoped WordPress would close
  have to be built there.
- Reviving the migration would start from the archive branch, rebased onto a
  schema that has kept moving.
- The `static/uploads -> media` symlink and `static/media/` left over from the
  migration stay untracked and are not part of any build.
