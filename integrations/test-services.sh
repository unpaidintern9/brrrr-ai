#!/bin/bash
set -eu
cd "$(dirname "$0")"
PYTHONPATH=runtime/searx-src runtime/search/bin/python discovery.py & search_pid=$!
node vector.mjs & rank_pid=$!
trap 'kill "$search_pid" "$rank_pid" 2>/dev/null || true; wait || true' EXIT
for port in 18483 18484; do
  for attempt in {1..60}; do
    if curl --silent --max-time 1 -o /dev/null "http://127.0.0.1:$port/"; then break; fi
    sleep 0.2
  done
done
cd ../community
BRRRR_SIDECARS=1 npm test
