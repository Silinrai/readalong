#!/usr/bin/env bash
# Run the Cloudflare/OpenNext build with webpack enabled, then always restore
# package.json so a failed build cannot leave the working tree modified.
set -euo pipefail

cleanup() {
  local status=$?
  trap - EXIT
  if ! pnpm restore-build-original; then
    echo "ERROR: failed to restore package.json after Cloudflare build" >&2
    status=1
  fi
  exit "$status"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

pnpm patch-build-webpack
NEXT_PUBLIC_APP_PLATFORM=web NODE_OPTIONS=--max-old-space-size=12288 opennextjs-cloudflare build
