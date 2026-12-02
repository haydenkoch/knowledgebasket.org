#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
wp=(docker compose -f infra/local/compose.yml run --rm --no-deps -e WP_CLI_CACHE_DIR=/tmp/kb-wp-cli-cache wp wp)

# Never use this convenience installer against staging or production.
[[ "$("${wp[@]}" eval 'echo wp_get_environment_type();')" == local ]] || {
  printf 'Plugin setup requires the local WordPress environment.\n' >&2
  exit 1
}
[[ "$("${wp[@]}" option get siteurl)" == https://knowledgebasket-cms.local ]] || {
  printf 'Plugin setup refuses an unexpected WordPress URL.\n' >&2
  exit 1
}

# Review updates deliberately. Never overwrite an existing different version.
for entry in secure-custom-fields:6.9.5 media-library-organizer:2.1.4 advanced-media-offloader:4.5.2; do
  slug="${entry%%:*}"
  expected="${entry##*:}"
  if "${wp[@]}" plugin is-installed "$slug"; then
    actual="$("${wp[@]}" plugin get "$slug" --field=version)"
    [[ "$actual" == "$expected" ]] || {
      printf '%s is %s; expected %s. Review before changing versions.\n' "$slug" "$actual" "$expected" >&2
      exit 1
    }
  else
    "${wp[@]}" plugin install "$slug" --version="$expected"
  fi
done
"${wp[@]}" plugin activate secure-custom-fields media-library-organizer
printf 'SCF and Media Library Organizer are active. Offloader activation/configuration is manual; existing state is unchanged.\n'
