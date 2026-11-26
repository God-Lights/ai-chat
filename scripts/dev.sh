#!/usr/bin/env bash
# Local dev: DO worker + Pages (functions + static) sharing one local D1 state dir.
set -euo pipefail
cd "$(dirname "$0")/.."
STATE=.wrangler/state

npx wrangler d1 migrations apply ai-chat --local --persist-to "$STATE" >/dev/null
npx wrangler dev -c worker/wrangler.toml --persist-to "$STATE" --port 8788 --inspector-port 9230 &
WORKER=$!
trap 'kill $WORKER 2>/dev/null || true' EXIT
sleep 3
npx wrangler pages dev public --port 8787 --persist-to "$STATE"
