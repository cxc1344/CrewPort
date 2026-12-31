#!/usr/bin/env bash
# Test-only CLI fixtures confined to this process's disposable PATH. No model calls to a real provider.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for name in claude codex; do
  cat >"$tmp/$name" <<'MOCK'
#!/bin/sh
case "$*" in
  --version) echo "mock 2.1.340" ;;
  "login status") echo "Logged in using ChatGPT" ;;
  "auth status") echo '{"loggedIn":true}' ;;
  *) exit 1 ;;
esac
MOCK
  chmod +x "$tmp/$name"
done
ln -s "$(command -v node)" "$tmp/node"
PATH="$tmp:/usr/bin:/bin" CREWPORT_TEST_ROUTES=1 node engine/smoke.mjs
