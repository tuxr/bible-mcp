# Deploy & Migration Runbook

Operational guide for shipping changes to the Bible MCP server and coordinating
the cross-repo dependency on the private `bible-api` Worker.

## Live targets

| What | URL / Target |
|------|--------------|
| MCP endpoint (prod) | `https://bible-mcp.dws-cloud.com/mcp` |
| Server info (JSON)  | `https://bible-mcp.dws-cloud.com` |
| Docs                | `https://tuxr.github.io/bible-mcp` |
| Bible API           | Private Cloudflare Worker (`bible-api`, Service-Binding-only — no public hostname; `workers_dev = false`) |

## Architecture & the cross-repo dependency

```
MCP Client → bible-mcp (this repo) ──[service binding]──► private bible-api → D1 Read Replicas
```

- `bible-mcp` and `bible-api` are **separate Workers in the same Cloudflare
  account**, wired by a **Service Binding** (`[[services]] binding = "BIBLE_API"`
  in `wrangler.toml`). `workers_dev = false` on both Workers; `bible-mcp` keeps
  `preview_urls = true` for PR preview builds.
- The MCP server is **dynamic**: `list_translations`, the `read_bible`
  translation toggle, and RTL detection all derive from whatever `bible-api`
  returns.
- **CI & Deployment**: `.github/workflows/ci.yml` runs `typecheck` and `test` on
  every PR and push to `main`. Merging to `main` deploys automatically via
  Cloudflare Workers Builds (`npm run deploy` remains as a manual fallback).

### RTL/language contract (important)

The reader renders right-to-left when the API response indicates Hebrew. Detection
order (see `src/translation-utils.ts`):

1. Server-provided `direction: "rtl" | "ltr"` in structured content (authoritative).
2. Fallback: `language` is `he` / `heb` / `he-*`, **or** translation `id === "wlc"`.

**Therefore any new Hebrew translation in `bible-api` should set `language: "he"`.**

## Adding a translation — go-live order

The gate is the **`bible-api` D1 migration**, not this repo.

### 1. `bible-api` first (owned in `tuxr/bible-api`)
- Reserve a `search_id`, run the pipeline (`data:download`, `data:parse`, `data:tag`),
  and seed/backfill production D1.
- Merge to `main` so Workers Builds deploys `bible-api`.
- Verify via D1 query or downstream consumer (`bible-web` / `bible-mcp`).

### 2. `bible-mcp` second (this repo, optional doc/description update)
- Pre-flight: `npm run typecheck`, `npm test`, `npm run test:coverage`, and `npx wrangler deploy --dry-run`.
- Open a PR, confirm CI + Workers Builds preview pass, and merge to `main`.
- Smoke-test prod (below).

## Pre-deploy checklist (this repo)

```bash
npm run typecheck
npm test
npm run test:coverage
npx wrangler deploy --dry-run
```

- Confirm `agents` (`^0.37.1`), `@modelcontextprotocol/server` (`2.4.0`), `@modelcontextprotocol/ext-apps` (`^2.2.0`), and `zod` (`^4.6.7`) remain aligned.

## Prod smoke tests (post-deploy)

Run against `https://bible-mcp.dws-cloud.com`:

- `GET /` → returns `version: "2.2.0"` and all 9 tools.
- `list_translations` → lists all 6 editions (`WEB`, `KJV`, `BSB`, `WLC`, `TCGNT`, `SBLGNT`).
- `compare_translations` (`"John 3:16"`, `["bsb", "web", "kjv", "sblgnt"]`) → returns parallel comparison.
- `lookup_lexicon` (`id: "G25"`) → returns `ἀγαπάω` entry with gloss and definition.
- `read_bible` (`"Genesis 1:1"`, `translation: "wlc"`) → renders right-to-left Hebrew.

## Rollback

- No database changes are made by `bible-mcp` deploys, so rollback is code-only:
  roll back the Worker version in the Cloudflare dashboard (Workers & Pages →
  `bible-mcp` → Deployments) or `npx wrangler rollback`, then revert on `main`.

## Observability

- Cloudflare dashboard → Workers & Pages → **bible-mcp** → Logs / Metrics
  (`[observability.logs] head_sampling_rate = 0.1`, `upload_source_maps = true`).
