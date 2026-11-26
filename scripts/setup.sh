#!/usr/bin/env bash
# One-time setup + first deploy. Needs `npx wrangler login` (or CLOUDFLARE_API_TOKEN) first.
set -euo pipefail
cd "$(dirname "$0")/.."

if grep -q REPLACE_WITH_D1_ID wrangler.toml; then
  OUT=$(npx wrangler d1 create ai-chat)
  echo "$OUT"
  ID=$(echo "$OUT" | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)
  [ -n "$ID" ] || { echo "could not parse D1 id; edit both wrangler.toml files by hand"; exit 1; }
  sed -i.bak "s/REPLACE_WITH_D1_ID/$ID/" wrangler.toml worker/wrangler.toml && rm -f wrangler.toml.bak worker/wrangler.toml.bak
fi

npx wrangler d1 migrations apply ai-chat --remote
npx wrangler deploy -c worker/wrangler.toml                      # DO worker first: Pages binds to it
npx wrangler pages project create ai-chat --production-branch main || true
npx wrangler pages deploy public --project-name ai-chat
