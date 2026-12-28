# BRRRR AI

BRRRR AI combines an owner-only OpenClaw assistant and a separate Cloudflare Workers application for Academy members. The community application provides project workspaces, deal and rehab tools, source-linked research, document retrieval, leads and durable reports.

## Components

- `staging/frontend` contains the owner Worker, browser application and deterministic R2 and finance tools. The live owner profile uses its own Cloudflare Access policy and private service bindings.
- `staging/worker.mjs` and `staging/config.mjs` contain the OpenClaw container integration. The single-owner container and persistent memory belong only to the owner.
- `community` implements the beta Worker and its two SQLite Durable Object classes. It verifies the Access audience and identity at entry. Workspace names derive from the verified subject. Shared Academy material requires a staff publication action.
- `community/tools.mjs` exposes the signed MCP endpoint and project assistant. Workflows can select up to four tools, stream progress, and resume successful steps using the same project, prompt and request ID. Calculations use explicit inputs. Reports snapshot the project sequence and execute via alarms.
- `integrations` contains optional SearXNG, pgvector and operator-driven OCR/PDF extraction. Hosted public discovery has a Wikimedia API fallback. Bounded article extraction uses a provider-controlled API and preserves the revision and attribution. Search combines private and approved educational passages only after scope filtering.
- `phase2` contains staging verification entry points. The component probe is an operator-only, expiring scheduled test using a dedicated synthetic workspace.
- `tools` contains the source publication check and an OpenClaw MCP connector. The connector uses the operator's normal Cloudflare Access session through cloudflared.

## Verification

Use Node.js 24 on a platform supported by the pinned workerd package. From the repository root:

```sh
(cd community && npm ci && npm run build && npm test)
(cd integrations && npm ci && npm test)
(cd staging/frontend && node build.mjs && node --test test.mjs access.test.mjs fast-tools.test.mjs cache.test.mjs)
(cd staging && node --test roster.test.mjs startup.test.mjs)
python3 tools/check-source.py
```

For the optional operator extractor, use Python 3.11 and the hash-locked `integrations/extract.lock` in a dedicated environment, then run `backport_pillow.py` inside that environment. It rebuilds the affected Pillow 13 native module from pinned sources with the upstream arithmetic fix. Run `python -m unittest extraction_test` and `python document_eval.py` from integrations. Reapply the fix after reinstalling the environment. Keep document decoding in an isolated operator process. [Upstream fix](https://github.com/python-pillow/Pillow/commit/f1d7ae17507a9131ee5f7599dd045a6ef4d40e08)

## Using the MCP server

The beta accepts Streamable HTTP JSON-RPC at `/mcp`, behind the same Access policy as the application. It exposes calculations, official research, leads, history, portfolio, reports and scoped knowledge search. Writes use the project and a stable request ID. For a dedicated individual OpenClaw client, install cloudflared, complete its normal interactive Access login for the approved beta host, and run `tools/register-openclaw.sh` in the intended OpenClaw profile. The script registers a stdio adapter and probes it. The owner backend also supports an optional private Cloudflare service binding named OWNER_TOOLS to the community Worker's OwnerProjectTools entrypoint. When bound, container configuration registers the brrrr-projects stdio adapter. Its intercepted MCP requests use a dedicated owner project store and carry no personal Access session. Enable the binding on a verified owner-backend release. Member clients continue to use their own authenticated workspaces. [OpenClaw MCP configuration](https://docs.openclaw.ai/tools/mcp)

## Release and recovery

The beta release workflow is manually dispatched on main, targets the protected-beta GitHub environment, and needs a trusted release runner with the existing Cloudflare authorization. The repository does not provision that runner. Configure the protected environment and restrict it to authorized maintainers before enabling releases. The configuration expects the existing HOST, ISSUER and AUD bindings. Assign staff subjects explicitly when authorizing Academy-wide publication. Verify the Access policy and preview settings before enabling the hostname.

Keep the incumbent Worker version before changing traffic. Restore its deployment if access, calculations or normal chat regress. Preserve the DO namespace and its schema when rolling back code. Test data restoration in an isolated workspace. For backend replacement, checkpoint the owner container and verify the backup first. The recovery backend commits a verified OpenClaw online backup to private R2 before returning a successful chat response. Two rotating recent archives bound storage. Graceful shutdown also retains a dated archive. Restore verifies the checksum when present, compares the extracted tree against the archive, and installs it before launching the gateway. When only the R2 archive survives, the service restores the gateway identity from the archived configuration before starting OpenClaw. A private text journal can supply missing recent context. The archive records a sequence watermark so turns already present in a restored transcript are skipped. Source control contains no deployment inventory, live roster, credentials, session assertions, original documents or backup archives.

Public source access does not grant access to the hosted owner application or beta. The operator manages beta membership in Cloudflare Access.
