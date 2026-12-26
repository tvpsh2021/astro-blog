#!/usr/bin/env bash
# Builds installable plugin archives in dist/.
# Usage: build-zip.sh [slug...]  Builds all plugins when no slug is given.
set -euo pipefail

cd "$(dirname "$0")"

if [ $# -eq 0 ]; then
  for main in */*.php; do
    slug="${main%%/*}"
    if [ "$main" = "$slug/$slug.php" ]; then set -- "$@" "$slug"; fi
  done
fi

mkdir -p dist
for slug in "$@"; do
  [ -f "$slug/$slug.php" ] || { echo "Unknown plugin: $slug" >&2; exit 1; }
  rm -f "dist/$slug.zip"
  # Keep the top-level slug folder so WordPress recognizes upgrades.
  zip -rqX "dist/$slug.zip" "$slug" -x '*.DS_Store' '*/README.md'
  echo "Built wordpress-plugin/dist/$slug.zip"
done
