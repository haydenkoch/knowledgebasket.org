#!/usr/bin/env bash
# Fails when drizzle/meta/_journal.json timestamps are not strictly increasing, or when
# src/lib/server/db/schema and the committed migrations in drizzle/ disagree.
# Runs `drizzle-kit generate` against a temporary copy of drizzle/ (no database, no changes
# to drizzle/) and fails unless it reports that there is nothing to generate.
set -euo pipefail
cd "$(dirname "$0")/.."

# Baselined databases skip ledger rows older than the baseline, so a migration whose `when`
# is not after the entry before it (the baseline included) would never be applied there.
node -e '
const { entries } = JSON.parse(require("fs").readFileSync("drizzle/meta/_journal.json", "utf8"));
let prev = 0;
for (const { tag, when } of entries) {
	if (!Number.isSafeInteger(when) || when <= prev) {
		console.error(`Journal order: ${tag} has when=${when}, which is not after ${prev}.`);
		console.error("Fix: regenerate the migration so its timestamp is later than every earlier entry.");
		process.exit(1);
	}
	prev = when;
}'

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
