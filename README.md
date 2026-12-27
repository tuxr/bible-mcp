# Lucet Bible MCP

Read a passage, compare translations, follow cross-references or study the
Greek and Hebrew behind a verse. Connect an MCP client to the hosted server
using **Streamable HTTP**. No API key or local installation is required.

```text
https://mcp.lucetbible.com/mcp
```

[Set up your app](https://lucetbible.com/mcp) ·
[Read on the web](https://lucetbible.com)

Try “Compare John 3:16 in BSB, WEB and SBLGNT” or “Find other uses of
Strong’s G25 in John.” If a client does not support the interactive reader,
ask for the passage as text.

## Connect

The [setup page](https://lucetbible.com/mcp) has steps for Claude, ChatGPT and
Claude Code, and links to guides for other apps. For Cursor, add this entry to
`.cursor/mcp.json`, or to `~/.cursor/mcp.json` for all projects, beside any
servers you already have. Other apps may use a different format.

```json
{
  "mcpServers": {
    "bible": {
      "url": "https://mcp.lucetbible.com/mcp"
    }
  }
}
```

If something doesn’t work:

- Use the complete address, including `/mcp`. In a browser, open the
  [server root](https://mcp.lucetbible.com/) to see the current catalog.
- If the app shows an old tool list, refresh or reconnect the server.
- If a passage is missing, check that the edition covers it. The Hebrew `wlc`
  has no John 3.
- After a rate limit, wait for the `Retry-After` interval before trying again.
- An app that only runs local servers needs a bridge such as
  [mcp-remote](https://www.npmjs.com/package/mcp-remote).

## Tools

| Tool | When to use it |
| --- | --- |
| `get_verse` | Read a verse, range or list such as `Romans 14:14, 22-23`. Set `include_words` to `true` for BSB aligned word study or tagged Greek/Hebrew, and `include_footnotes` to `true` for translator notes or textual apparatus. |
| `get_chapter` | Get a chapter with navigation. Set `include_words` to `true` for BSB aligned word study or tagged Greek/Hebrew, and `include_footnotes` to `true` for footnotes. |
| `read_bible` | Open a passage in the interactive reader in clients that support MCP Apps. |
| `compare_translations` | Compare two to six editions. The default selection is BSB, WEB and KJV. |
| `search_bible` | Search one translation. Filter by book or testament. Use `OT,NT` for the 66-book canon or `OT,AP` for Septuagint editions. Hebrew and Greek searches ignore diacritics. |
| `get_cross_references` | Find ranked related passages for one verse. Supply `ref_versification: "wlc"` for Masoretic verse numbering. Cross-testament previews can fall back to BSB. |
| `lookup_lexicon` | Look up one Strong’s `id` such as `H7225`, or pass up to 50 in `ids`. |
| `find_word_occurrences` | Find verses containing a Strong’s ID. Choose the original-language `source` and the display `translation` separately. Display defaults to BSB. |
| `list_books` | Browse book IDs and chapter counts. Filter by `OT`, `NT`, `AP`, `OT,NT`, or `OT,AP`. |
| `list_translations` | Check available editions, languages, testaments, versification, and capabilities (footnotes, aligned words, original-language tagging). |
| `get_random_verse` | Pick a verse, optionally restricted to a book or testament. |

## Prompts

Clients that expose MCP prompts can also start with one of these templates.

| Prompt | Arguments |
| --- | --- |
| `daily-verse` | Optional `testament` and `translation` for a verse and reflection questions. |
| `study-passage` | A `reference`, such as `Psalm 23`, and optional `translation`. |
| `topical-search` | A `topic`, such as `mercy`, and optional `testament` and `translation`. |

## Editions

Verse lookup defaults to `web` (World English Bible). Both `web` and `kjv`
(King James Version) include the Apocrypha and translator footnotes. `bsb`
(Berean Standard Bible) and `msb` (Majority Standard Bible, Byzantine/Majority
Text NT) cover 66 books; `bsb` also includes aligned English-to-original word
study (`include_words: true`) and translator footnotes (`include_footnotes: true`).
For the Septuagint (`OT,AP`, LXX versification), choose `brenton` (Brenton’s
English Septuagint, with footnotes) or `lxx` (Greek Septuagint). For tagged
original-language word study, choose `wlc` (Westminster Leningrad Codex, Hebrew
Old Testament), `tcgnt` (Text-Critical Greek New Testament, with textual
apparatus) or `sblgnt` (SBL Greek New Testament, with textual apparatus). Check
the testament coverage via `list_translations` before requesting a passage from
a single-testament or `OT,AP` edition.

## Agent plugin

Clients that support [Agent Plugins](https://agent-plugins.org/) can use
[plugin.json](plugin.json), the hosted [server configuration](mcp.json) and
the [scripture lookup skill](skills/scripture-lookup/SKILL.md) together.
The plugin connects to the same public endpoint. Configure it once, either
as a plugin or as a [remote server](#connect).

## Develop locally

Use Node.js 22.19+ and npm. Tests, MCP discovery and the reader resource
work without access to the private scripture service.

```sh
npm ci
npm run typecheck
npm test
npm run dev:local -- --local --port 8792
```

In another terminal, run `curl -fsS http://127.0.0.1:8792/` for metadata or
`npm run inspect` and connect to `http://127.0.0.1:8792/mcp` over Streamable HTTP.
Passage lookups require a compatible local backend on `http://localhost:8787`.
For another port, add `--var BIBLE_API_URL:http://127.0.0.1:8788` to `dev:local`.
There is no public Lucet REST endpoint.

[The Worker](src/index.ts) uses a stateless SDK v2 server for each request.
The [client](src/api-client.ts) shares a bounded cache and in-flight requests
within the isolate. In production it calls the private `BIBLE_API` service
binding. See the [release runbook](RUNBOOK.md) for verification and deployment.

### Add a tool or prompt

1. Register it in [mcp-server.ts](src/mcp-server.ts), inside `createServer`.
   Tools use `snake_case` names and prompts use `kebab-case`. Define the Zod
   input at module scope and reuse the shared schemas.
2. Add the name to `SERVER_INFO` in [index.ts](src/index.ts), and to the tables
   above. Add tools to the [plugin skill](skills/scripture-lookup/SKILL.md) too.
3. Cover success and invalid input in
   [mcp-handlers.test.ts](src/mcp-handlers.test.ts), and upstream failure for
   tools. Then run the checks above. A smoke test fails if the published names
   differ.

[AGENTS.md](AGENTS.md) has the rules for tools, caching and the interactive reader.

## Credits and license

The [MIT license](LICENSE) covers this server. Scripture and study data have
their own terms. Sources include [eBible](https://ebible.org/),
[Berean Bible](https://berean.bible/), [STEPBible](https://github.com/STEPBible/STEPBible-Data)
and [Open Scriptures](https://github.com/openscriptures/strongs).
Cross-references come from [OpenBible.info](https://www.openbible.info/labs/cross-references/)
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
