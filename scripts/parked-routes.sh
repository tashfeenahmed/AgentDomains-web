#!/usr/bin/env bash
# Worker-less routes that keep the parked catch-all (*.makes.fyi/*) off hosts
# that are proxied to a real origin. Cloudflare uses the most specific route, and
# a route with no script means "no Worker here". Run before deploying parked/.
# Needs CF_API_TOKEN with Workers Routes edit on the zone.
set -euo pipefail
ZONE_MAKES=76376d4f110f6bc4bda49c2b5fc0a3b5
for host in i99.makes.fyi admin-i99.makes.fyi wa-i99.makes.fyi; do
  curl -s -X POST "https://api.cloudflare.com/client/v4/zones/$ZONE_MAKES/workers/routes" \
    -H "Authorization: Bearer $CF_API_TOKEN" -H "Content-Type: application/json" \
    -d "{\"pattern\":\"$host/*\"}" | python3 -c "import json,sys; r=json.load(sys.stdin); print('$host', 'ok' if r.get('success') else r.get('errors'))"
done
