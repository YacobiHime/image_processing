#!/bin/sh
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "Node.js が入っていません。 https://nodejs.org/ から LTS 版を入れてください。"; exit 1; }
exec node scripts/start.mjs
