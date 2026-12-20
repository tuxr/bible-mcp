# Lucet Bible MCP Server

A public MCP (Model Context Protocol) server for Bible verse lookup, chapter reading, full-text search, side-by-side translation comparison, and Greek/Hebrew lexicon word study — part of [Lucet Bible](https://lucetbible.com) and powered by [Bible API](https://github.com/tuxr/bible-api) on Cloudflare Workers + D1.

**Web App:** https://lucetbible.com  
**Documentation:** https://tuxr.github.io/bible-mcp  
**MCP Endpoint:** `https://mcp.lucetbible.com/mcp`

## Features

- 📖 **Get Verse & Interactive Reader** — Retrieve single verses, ranges, chapters, or comma-separated references with context inheritance (plus an interactive MCP App reader UI)
- ⚖️ **Compare Translations** — Compare the same verse or passage across 2–6 editions in parallel in a single call
- 🔍 **Search Bible** — Full-text search across ~144,500 verses with book/testament (`OT`, `NT`, `AP`, `OT,NT`) filters and automatic Hebrew/Greek diacritic folding
- 📘 **Greek & Hebrew Word Study** — Optional per-word Strong's tagging, lemmas, morphology, and glosses on `get_chapter`, single & batch `lookup_lexicon`, and original-language concordance lookup via `find_word_occurrences`
- 📚 **List Books & Translations** — Browse all 86 books (OT + NT + Apocrypha) and all 6 editions
- 🎲 **Random Verse** — With optional book/testament filters

## Available Tools

| Tool | Description |
|------|-------------|
| `read_bible` | Interactive MCP App reader with book/chapter browser, red-letter Jesus segments, RTL Hebrew support, and translation toggle |
| `get_cross_references` | Ranked related passages for one verse with previews, `limit`/`offset` pagination, automatic `bsb` fallback for single-testament editions (`wlc`, `sblgnt`, `tcgnt`), and optional `ref_versification="wlc"` (OpenBible.info, CC BY 4.0) |
| `get_verse` | Fetch verses by reference (e.g., `"John 3:16"`, `"Romans 8:28-39"`, `"Romans 14:14, 22-23"`) |
| `get_chapter` | Get a full chapter with prev/next navigation hints and optional `include_words=true` word-study tagging |
| `compare_translations` | Compare a passage across 2–6 translations in parallel (default: `bsb`, `web`, `kjv`) |
| `search_bible` | Full-text search with `book`, `testament` (`OT`, `NT`, `AP`, `OT,NT`), `limit`, and `offset` |
| `lookup_lexicon` | Look up Greek (`G*`) or Hebrew (`H*`) Strong's lexicon entries by single `id` or batch `ids` |
| `find_word_occurrences` | Find all verses where a Greek (`G*`) or Hebrew (`H*`) Strong's word occurs, with book distribution, contextual glosses, and book/pagination filters |
| `list_books` | List Bible books with chapter counts, filterable by testament |
| `list_translations` | Show all available translations |
| `get_random_verse` | Get a random verse, optionally filtered by book or testament |

## Supported Translations

- `web` — World English Bible (default, OT + NT + Apocrypha)
- `kjv` — King James Version (OT + NT + Apocrypha)
- `bsb` — Berean Standard Bible (66-book canon)
- `wlc` — Westminster Leningrad Codex (Hebrew Old Testament, word-study tagged)
- `tcgnt` — Text-Critical Greek New Testament (Greek NT, word-study tagged)
- `sblgnt` — SBL Greek New Testament (Greek NT, word-study tagged)

Use `list_translations` to inspect the live catalogue.

## Development

### Prerequisites

- Node.js 22+
- A local or self-hosted [Bible API](https://github.com/tuxr/bible-api) instance (production `bible-api` is private / Service-Binding-only)

### Setup

```bash
npm ci
# In another terminal, start bible-api locally on http://localhost:8787
npm run dev:local
```

Your MCP server will be running at `http://localhost:8787/mcp` (or the port Wrangler prints if `bible-api` is on `8787`).

### Testing & Coverage

```bash
npm run typecheck      # Type-check production + test configs
npm test               # Run unit & MCP integration tests
npm run test:coverage  # Run tests with Node v8 coverage report
npm run inspect        # Open MCP Inspector
```

## Deployment

Merging to `main` deploys automatically via Cloudflare Workers Builds (with `workers_dev = false` and `preview_urls = true`). For manual or self-hosted deploys:

```bash
npm run deploy
```

## Connecting to Claude.ai

1. Go to **Claude.ai Settings → Connectors**
2. Add the MCP server URL: `https://mcp.lucetbible.com/mcp`
3. All 11 Bible tools and 3 prompts will be available in your conversations

## Cursor / Agent Plugin

This repository is an [Agent Plugin](https://agent-plugins.org/) (`plugin.json` + `mcp.json` + `skills/`). It does **not** start a local MCP process or wrap a REST API. Cursor loads the skill and connects to the **hosted** Streamable HTTP endpoint:

`https://mcp.lucetbible.com/mcp`

No API key is required.

### Install from this repo (local plugin path)

1. Clone or use a local checkout of this repository.
2. Point Cursor at it as a local plugin (symlink or copy):

```bash
ln -s /path/to/bible-mcp ~/.cursor/plugins/local/bible-mcp
```

3. Restart Cursor, or run **Developer: Reload Window**.
4. In **Customize**, confirm the `bible-mcp` plugin: skill `scripture-lookup` and MCP server `bible`.

On Teams/Enterprise, local plugin imports may need to be enabled by an admin.

## Example Usage

Once connected, you can ask your AI assistant things like:

- "Compare John 3:16 across BSB, WEB, KJV, and SBLGNT"
- "Read Romans 14:14, 22-23" (comma-separated with context inheritance)
- "Look up Strong's G25 (agapaō) and H7225 (reshit) in the lexicon"
- "Find every verse where Strong's G25 (agapaō) occurs in the Gospel of John"
- "Get John 3 in SBLGNT with word-study tagging"
- "Search the 66-book Bible (OT,NT) for 'faith'"
- "Read Genesis 1:1 in WLC Hebrew"

## Architecture

```mermaid
graph LR
    Client([AI Client]) -->|Streamable HTTP MCP| MCP[Bible MCP Worker]
    MCP -->|Service Binding + Isolate LRU Cache| API[Bible API Worker]
    API -->|D1 Read Replication| D1[(D1 SQLite + FTS5)]
```

- **MCP Server:** Cloudflare Worker (`agents` + `@modelcontextprotocol/sdk`) with bounded in-isolate LRU caching & in-flight request deduplication
- **Bible API:** Private Cloudflare Worker ([GitHub](https://github.com/tuxr/bible-api)) bound over Cloudflare Service Bindings
- **Database:** Cloudflare D1 (~144,500 verses, Strong's lexicons, keyed contentless FTS5 `verses_search`)

### API Connection Options

| Option | Use Case | Configuration |
|--------|----------|---------------|
| **Service Binding (recommended)** | Both workers in the same Cloudflare account (private, zero public HTTP) | Configure `[[services]]` in `wrangler.toml` |
| **Self-hosted HTTP API** | Cross-account or local dev (`bible-api` running locally) | Set `BIBLE_API_URL` in `wrangler.toml` |

**Using a Service Binding (default in `wrangler.toml`):**
```toml
[[services]]
binding = "BIBLE_API"
service = "bible-api"  # Your Bible API worker name
```

**Using a self-hosted HTTP API:**
```toml
[vars]
BIBLE_API_URL = "https://your-bible-api.example.com"
```

## License

MIT
