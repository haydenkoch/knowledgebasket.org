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

dump() {
	# Drop comments, blank lines, and per-database noise from newer pg_dump clients
	# (\restrict tokens, pg_attver column options).
	"${PG_DUMP:-pg_dump}" --schema-only --no-owner --no-privileges --schema=public "$1" |
		grep -v -e '^--' -e '^$' -e '^\\restrict' -e '^\\unrestrict' -e 'SET (pg_attver='
}

# Dump to files (not process substitution) so a failed pg_dump fails the script instead of
# comparing two empty outputs as equal.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
dump "$a" >"$tmp/a.sql" || { echo "pg_dump failed for the first database." >&2; exit 1; }
dump "$b" >"$tmp/b.sql" || { echo "pg_dump failed for the second database." >&2; exit 1; }
if ! grep -q 'CREATE TABLE' "$tmp/a.sql"; then
	echo "First database dump has no tables; refusing to compare." >&2
	exit 1
fi

if diff -u "$tmp/a.sql" "$tmp/b.sql"; then
	echo "Schemas match."
else
	echo "Schema mismatch between the two databases (see diff above)." >&2
	exit 1
fi
