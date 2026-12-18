# AGENTS.md

Guidance for AI agents and humans working in this repository.

## Live URLs

- **Documentation:** https://tuxr.github.io/bible-mcp
- **MCP Endpoint:** `https://bible-mcp.dws-cloud.com/mcp`
- **Server Info (JSON):** https://bible-mcp.dws-cloud.com
- **Bible API:** Private Cloudflare Worker (`tuxr/bible-api`) accessed exclusively via Cloudflare Service Binding (`env.BIBLE_API`) in production (`workers_dev = false`, no public hostname).

## Commands

```bash
npm run dev            # Start local dev server (requires local bible-api service binding)
npm run dev:local      # Start local dev against BIBLE_API_URL=http://localhost:8787
npm run deploy         # Manual fallback deploy to Cloudflare Workers (merging to main deploys via Workers Builds)
npm run inspect        # Open MCP Inspector for testing
npm test               # Run unit + integration tests
npm run test:coverage  # Run tests with Node v8 coverage report
npm run typecheck      # Type check production + test configs
```

For deploy/migration procedures and the cross-repo `bible-api` dependency, see [RUNBOOK.md](RUNBOOK.md).

## Architecture

This is a stateless MCP server hosted on Cloudflare Workers (`workers_dev = false`, `preview_urls = true`, `[limits] cpu_ms = 250`, `upload_source_maps = true`, `head_sampling_rate = 0.1`) that communicates with `bible-api` ([GitHub](https://github.com/tuxr/bible-api)).

```
MCP Client → bible-mcp Worker ──[Service Binding + Isolate LRU Cache]──► private bible-api Worker → D1 Read Replicas
```

**API Connection Options:**
- **Service Binding (production default):** `[[services]] binding = "BIBLE_API" service = "bible-api"` — zero-hop internal Worker call, no public API exposure.
- **Self-hosted / Local HTTP:** Set `BIBLE_API_URL` in `wrangler.toml` (e.g. `http://localhost:8787` in `[env.dev.vars]`). Trailing slashes are stripped automatically.

**Performance & Caching:**
- `src/index.ts` caches `FetchApi` per `env` identity in a `WeakMap` (no module-level `env` capture) and pre-serializes `SERVER_INFO_JSON` at module load.
- `src/api-client.ts` includes a bounded in-isolate LRU cache + in-flight request coalescing for immutable/stable `bible-api` paths (`/translations` & `/books` max 16, `/verses/` & `/chapters/` & `/lexicon` max 128, `/search?` max 64 with 5-minute TTL; `/random` and errors are never cached).
- `src/mcp-server.ts` hoists all Zod schemas, tool annotations, and static metadata to module scope so `createServer()` does minimal per-request allocation.

**Routes:**
- `/` — Pre-serialized server info JSON (`SERVER_INFO`)
- `/mcp` — Streamable HTTP MCP protocol endpoint
- `/favicon.svg`, `/favicon.ico` — Book icon favicon
- `/api`, `/connect` — 301 redirect to `/mcp`

**Source layout (`src/`):**

| Module | Role |
|--------|------|
| `index.ts` | Worker entry: routes (`/`, `/mcp`, favicon), `SERVER_INFO`, per-`env` `WeakMap` for `createFetchApi` → `createServer` |
| `api-client.ts` | `createFetchApi()`, bounded LRU isolate cache, in-flight deduplication, error formatting (`formatToolError`, `formatApiError`), 429 retry/backoff |
| `mcp-server.ts` | `createServer(fetchApi)` — 9 MCP tools (`registerTool` + `annotations`), 3 prompts, `read_bible` app resource, `isChapterReference()` |
| `bible-reader-html.ts` | Inline HTML for the `read_bible` MCP App UI (strict 5-char `escapeHtml`, safe `findByDataset` DOM matching, sanitized chapter counts) |
| `translation-utils.ts` | Shared translation/RTL helpers (server + reader UI injection) |
| `test-helpers.ts` | Shared test utilities (`createTestFetchApi`, `createRouteMockFetchApi`, 6-edition `MOCK_TRANSLATIONS`) |
| `api-client.test.ts` | Unit tests for API client, retries, LRU cache, TTL, deduplication, and error formatting |
| `mcp-handlers.test.ts` | Integration tests for all 9 tools, annotations, 3 prompts, UI resource, and `isChapterReference()` |
| `bible-reader-html.test.ts` | Accessibility, segments, and executable `node:vm` XSS/selector hardening tests |
| `translation-utils.test.ts` | RTL detection, parser, and inline-utils parity tests |

**Bible API endpoints used:**
- `GET /v1/verses/{reference}?translation=...[&segments=1]` — Fetch verses (also called in parallel by `compare_translations`)
- `GET /v1/chapters/{book}/{chapter}?translation=...[&segments=1][&words=1]` — Fetch full chapter with navigation and optional word study
- `GET /v1/search?q=...&book=...&testament=...&limit=...&offset=...&translation=...` — Full-text search (`OT`, `NT`, `AP`, `OT,NT`)
- `GET /v1/lexicon/{id}` and `GET /v1/lexicon?ids=...` — Single and batch Strong's lexicon lookup
- `GET /v1/books?testament=...` — List books with chapter counts
- `GET /v1/translations` — List available translations
- `GET /v1/random?translation=...&book=...&testament=...` — Random verse

## Current Tools & Prompts

**Tools** (all registered via `server.registerTool()` or `registerAppTool()` with MCP `annotations`):
| Tool | Annotations | Description |
|------|-------------|-------------|
| `read_bible` | `readOnly`, `idempotent` | Interactive MCP App reader with navigation and translation toggle |
| `get_verse` | `readOnly`, `idempotent` | Retrieve verse text by reference (single, range, comma-separated) |
| `get_chapter` | `readOnly`, `idempotent` | Get full chapter with nav hints and optional `include_words=true` word study |
| `compare_translations` | `readOnly`, `idempotent` | Compare 2–6 translations in parallel in one tool call |
| `search_bible` | `readOnly`, `idempotent` | Full-text search across English, Hebrew, and Greek (`OT`, `NT`, `AP`, `OT,NT`) |
| `lookup_lexicon` | `readOnly`, `idempotent` | Look up single or batch Greek/Hebrew Strong's lexicon entries |
| `list_books` | `readOnly`, `idempotent` | List all 86 books with chapter counts |
| `list_translations` | `readOnly`, `idempotent` | List available translations (`web`, `kjv`, `bsb`, `wlc`, `tcgnt`, `sblgnt`) |
| `get_random_verse` | `readOnly`, non-`idempotent` | Get a random verse for inspiration |

**Prompts** (user-invoked templates):
| Prompt | Description |
|--------|-------------|
| `daily-verse` | Random verse with reflection prompts |
| `study-passage` | Deep dive with context and analysis |
| `topical-search` | Find and explore verses on a topic |

## Adding New Tools

Always hoist Zod input schemas to module scope and register tools with `server.registerTool()` including explicit `title` and `annotations`:

```typescript
const MY_TOOL_SCHEMA = {
  param: z.string().min(1).describe("..."),
};

server.registerTool(
  "tool_name",
  {
    title: "Human-Readable Title",
    description: "Description",
    inputSchema: MY_TOOL_SCHEMA,
    annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
  },
  async ({ param }) => {
    const data = await fetchApi<ResponseType>(`/endpoint?param=${encodeURIComponent(param)}`);
    if (isError(data)) {
      return formatToolError(data);
    }
    return { content: [{ type: "text", text: "response" }] };
  }
);
```

## Security (XSS Prevention in `bible-reader-html.ts`)

- Escape all 5 HTML special characters (`&`, `<`, `>`, `"`, `'`) in `escapeHtml()` — never rely on `div.innerHTML` for attribute contexts.
- Never interpolate untrusted/API strings into CSS attribute selectors (`querySelector('[data-book="..."]')`); use `findByDataset()` to match `element.dataset` values directly.
- Sanitize numeric counts (`book.chapters`) to bounded integers before HTML interpolation.

## Version Constraints & CI

- Uses the stateless MCP SDK v2 stack: `agents` (`^0.37.1`, `agents/mcp/server`), `@modelcontextprotocol/server` (`2.4.0`), `@modelcontextprotocol/ext-apps` (`^2.2.0`), and `zod` (`^4.6.7`).
- `.github/workflows/ci.yml` runs `npm ci`, `npm run typecheck`, and `npm test` on pushes and pull requests to `main`.
- Always work on a feature branch and open a PR; merging to `main` deploys automatically via Cloudflare Workers Builds.

## Observability

Logs and metrics are enabled via `[observability]` (`head_sampling_rate = 0.1`) in `wrangler.toml`. View in Cloudflare dashboard under Workers & Pages → `bible-mcp` → Logs/Metrics.
