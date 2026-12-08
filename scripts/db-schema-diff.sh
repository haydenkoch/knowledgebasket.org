#!/usr/bin/env bash
# Compares the public schema of two databases with pg_dump and fails if they differ.
# CI uses it to prove that a database built from the committed migrations is identical
# to one built by `drizzle-kit push` straight from the schema code.
#
#   scripts/db-schema-diff.sh <database-url-a> <database-url-b>
#
# Set PG_DUMP to use a specific pg_dump binary.
set -euo pipefail
a="${1:?usage: db-schema-diff.sh <url-a> <url-b>}"
b="${2:?usage: db-schema-diff.sh <url-a> <url-b>}"

# Keep libpq environment defaults from redirecting a URL supplied by the baseline command.
unset PGHOSTADDR PGSERVICE

dump() {
	local url="$1"
	shift
	# Preserve blank lines and comments in SQL bodies. Normalize only the dump's version
	# banner, psql guard tokens, and standalone internal column-version metadata.
	"${PG_DUMP:-pg_dump}" --schema-only --no-owner --no-privileges --schema=public --dbname="$url" "$@" |
		awk '
			NR < 10 && /^-- Dumped (from database|by pg_dump) version / { next }
			/^\\(un)?restrict [[:alnum:]]+$/ { next }
			/^ALTER TABLE .* ALTER COLUMN .* SET \(pg_attver=\047[0-9]+\/[0-9]+\047\);$/ { next }
			{ print }
		'
}

# Dump to files (not process substitution) so a failed pg_dump fails the script instead of
# comparing two empty outputs as equal.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
dump "$a" >"$tmp/a.sql" || { echo "pg_dump failed for the first database." >&2; exit 1; }
snapshot_args=()
if [[ -n "${3:-}" ]]; then
	snapshot_args=(--snapshot="$3")
fi
dump "$b" "${snapshot_args[@]+"${snapshot_args[@]}"}" >"$tmp/b.sql" || { echo "pg_dump failed for the second database." >&2; exit 1; }
if ! grep -q '^CREATE TABLE ' "$tmp/a.sql" || ! grep -q '^CREATE TABLE ' "$tmp/b.sql"; then
	echo "A database dump has no tables; refusing to compare." >&2
	exit 1
fi

if diff -u "$tmp/a.sql" "$tmp/b.sql"; then
	echo "Schemas match."
else
	echo "Schema mismatch between the two databases (see diff above)." >&2
	exit 1
fi
