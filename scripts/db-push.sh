#!/usr/bin/env bash
set -euo pipefail

for arg in "$@"; do
	case "$arg" in
		--force|--strict|--verbose|--help|-h) ;;
		*) echo 'db:push takes only --force, --strict, --verbose or --help.' >&2; exit 1 ;;
	esac
done

exec pnpm exec drizzle-kit push --config drizzle.config.ts "$@"
