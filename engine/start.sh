#!/bin/sh
set -eu
cd "$(dirname "$0")"
node -e "const [a,b]=process.versions.node.split('.').map(Number); if (a<24||(a===24&&b<9)) throw Error('请使用 Node.js 24.9 或更高的 24 LTS')"
if ! node deps.mjs; then
  npm ci --ignore-scripts --no-audit --no-fund
  node deps.mjs ready
fi
exec node desktop.mjs
