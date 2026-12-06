#!/bin/bash
# Run in Terminal on the Mac; never pass a key as a command-line argument.
set +x
set -euo pipefail
umask 077
root="$HOME/.config/sentra/maia"
cd "$(dirname "$0")/.."
case "${1:-live}" in connect|live|fixture) ;; *) echo 'Expected connect, live, or fixture.' >&2; exit 1;; esac
profile=runtime.env
keydir=readonly
if [[ "${1:-live}" == fixture ]]; then
  profile=fixture-runtime.env
  keydir=fixture-secrets
  mode=fixture
  origin=''
  header=''
  tenant=fixture
else
  [[ -t 0 ]] || { echo 'Run this in an interactive Terminal.' >&2; exit 1; }
  origin=${MAIA_BASE_URL:-$(node --input-type=module -e 'import {productionOrigin} from "./maia/upstream.mjs";process.stdout.write(productionOrigin)')}
  node --input-type=module -e 'import { baseUrl } from "./maia/upstream.mjs"; baseUrl(process.argv[1]); if (!/^[a-zA-Z0-9:/._-]+$/.test(process.argv[1])) process.exit(1)' "$origin"
  printf 'Read-only connection to %s (Authorization: Bearer).\n' "$origin"
  if [[ -n "${MAIA_BASE_URL:-}" ]]; then
    read -r -p 'Use this explicitly overridden API address? Type yes: ' confirm
    [[ "$confirm" == yes ]] || exit 1
  fi
  header=Authorization
  read -r -p 'Local tenant label [production]: ' tenant
  tenant=${tenant:-production}
  [[ "$tenant" =~ ^[a-zA-Z0-9-]{1,64}$ ]] || { echo 'Invalid tenant label.' >&2; exit 1; }
  keydir="readonly-$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update(JSON.stringify(process.argv.slice(1))).digest("hex").slice(0,32))' "$origin" "$header" "$tenant")"
  read -rs -p 'Maia read-only API key (key only, input hidden): ' secret
  printf '\n'
  [[ -n "$secret" && "$secret" != *[[:space:]]* && "$secret" != *[[:cntrl:]]* ]] || { echo 'Enter the raw key without the Bearer prefix.' >&2; exit 1; }
  mkdir -p "$root/$keydir"
  chmod 700 "$root" "$root/$keydir"
  tmp=$(mktemp "$root/$keydir/.read-key.XXXXXX")
  trap 'rm -f "$tmp"' EXIT
  printf '%s' "$secret" > "$tmp"
  unset secret
  mv "$tmp" "$root/$keydir/read-key"
  mode=live
fi
mkdir -p "$root/$keydir" "$root/state"
chmod 700 "$root" "$root/$keydir" "$root/state"
tmp=$(mktemp "$root/.runtime.XXXXXX")
trap 'rm -f "$tmp"' EXIT
printf 'MAIA_MODE=%s\nMAIA_BASE_URL=%s\nMAIA_AUTH_HEADER=%s\nMAIA_TENANT=%s\nMAIA_LOCAL_UID=%s\nMAIA_LOCAL_GID=%s\nMAIA_CREDENTIAL_DIR_NAME=%s\n' \
  "$mode" "$origin" "$header" "$tenant" "$(id -u)" "$(id -g)" "$keydir" > "$tmp"
mv "$tmp" "$root/$profile"
if [[ "${1:-live}" == connect ]]; then
  export MAIA_MODE=live MAIA_BASE_URL="$origin" MAIA_AUTH_HEADER="$header" MAIA_TENANT="$tenant" MAIA_CREDENTIAL_DIR_NAME="$keydir"
  docker compose --env-file "$root/$profile" -f docker-compose.local.yml -f docker-compose.maia.yml up -d --build --wait
  exec node scripts/check-maia.mjs live --wait
fi
echo 'Configuration stored privately. From this project directory run:'
printf 'docker compose --env-file "$HOME/.config/sentra/maia/%s" -f docker-compose.local.yml -f docker-compose.maia.yml up -d --build\n' "$profile"
printf 'Then verify the configured source: node scripts/check-maia.mjs %s\n' "$mode"
