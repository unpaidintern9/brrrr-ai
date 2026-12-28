#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
openclaw mcp add brrrr-academy --command node --arg "$root/openclaw-mcp.mjs"
openclaw mcp doctor brrrr-academy --probe
