#!/usr/bin/env bash
# Fails when src/lib/server/db/schema and the committed migrations in drizzle/ disagree.
# Runs `drizzle-kit generate` against a temporary copy of drizzle/ (no database, no changes
# to drizzle/) and fails unless it reports that there is nothing to generate.
set -euo pipefail
cd "$(dirname "$0")/.."

# drizzle-kit prefixes --out with "./", so the copy must live at a relative path.
tmp="$(mktemp -d ./.drizzle-drift-check.XXXXXX)"
trap 'rm -rf "$tmp"' EXIT
cp -R drizzle/. "$tmp/"

# Flags mirror drizzle.config.ts (dialect, schema); --out points generate at the copy.
# drizzle-kit can exit 0 on errors, so the output is checked explicitly below.
status=0
out="$(pnpm exec drizzle-kit generate --dialect postgresql \
	--schema ./src/lib/server/db/schema/index.ts --out "$tmp" --name schema_drift 2>&1)" || status=$?

if compgen -G "$tmp/*_schema_drift.sql" >/dev/null; then
	echo "Schema drift: src/lib/server/db/schema has changes with no committed migration."
	echo "Missing migration SQL would be:"
	echo
	cat "$tmp"/*_schema_drift.sql
	echo
	echo "Fix: run \`pnpm db:generate --name <change>\`, review the SQL, and commit it."
	exit 1
fi
if (( status != 0 )) || ! grep -Fq 'No schema changes, nothing to migrate' <<<"$out"; then
	echo "$out"
	echo "drizzle-kit generate did not report a clean result (see output above)." >&2
	exit 1
fi
echo "Migrations match the schema."
