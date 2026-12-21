---
name: scripture-lookup
description: Look up, search, compare, cross-reference, and study Bible verses and Greek/Hebrew lexicon entries or word occurrences via the hosted Bible MCP. Use when the user asks for Scripture, a verse or passage reference, a chapter to read, a translation comparison, cross-references / related passages, a Strong's lexicon lookup, a Hebrew/Greek word concordance, a topical or keyword Bible search, a random verse, available translations, or a list of books. Never invent verse text.
---

# Scripture lookup

Use the **Bible MCP** tools from this plugin (`bible` server). Do not fetch any REST Bible API yourself, and do not invent, paraphrase-as-quote, or complete verse text from memory.

## When to call which tool

- **`get_verse`** — default for free-form references (single verse, range, comma-separated refs, or a chapter given as a reference string); pass `include_words: true` for BSB aligned English-to-original word study or WLC/TCGNT/SBLGNT tagging, and `include_footnotes: true` for translator notes or textual apparatus.
- **`get_chapter`** — when the user wants a full chapter with prev/next navigation (book + chapter number); supports `include_words: true` (BSB aligned English or `wlc`, `tcgnt`, `sblgnt`) and `include_footnotes: true`.
- **`compare_translations`** — when the user wants the same passage compared across 2–6 translations side by side in a single call.
- **`search_bible`** — keyword or topical discovery (supports English, Hebrew, and Greek including `lxx` with automatic diacritic folding, plus `testament: "OT,NT"` for the 66-book canon, `testament: "OT,AP"` for Septuagint editions, `limit`, and `offset`).
- **`get_cross_references`** — vote-ranked related passages with previews for one verse (OpenBible.info, CC BY 4.0); supports `limit` (1–25), `offset` (0–100) for pagination, automatic `bsb` fallback previews for single-testament and OT/AP editions (`wlc`, `sblgnt`, `tcgnt`, `brenton`, `lxx`), and optional `ref_versification: "wlc"` when supplying a Hebrew Masoretic reference.
- **`lookup_lexicon`** — look up single (`id`) or batch (`ids`) Greek (`G*`) or Hebrew (`H*`) Strong's lexicon entries.
- **`find_word_occurrences`** — original-language concordance for a Strong's ID (`G*` / `H*`) with book distribution, contextual glosses, `book` filter, `source` (`wlc`, `sblgnt`, `tcgnt`), display `translation` (default `bsb`), and `limit`/`offset` pagination.
- **`list_books`** — book names, IDs, chapter counts, or testament lists (`OT`, `NT`, `AP`, `OT,NT`, `OT,AP`).
- **`list_translations`** — which translation IDs, testaments, versification systems, and capabilities (footnotes, aligned words, original-language tagging) exist.
- **`get_random_verse`** — a random verse, optionally filtered by book or testament.
- **`read_bible`** — open an interactive MCP App reader UI when supported by the client.

## Translations

- **`web`** — World English Bible (default, OT + NT + Apocrypha; footnotes).
- **`kjv`** — King James Version (OT + NT + Apocrypha; footnotes).
- **`bsb`** — Berean Standard Bible (66-book canon; aligned English-to-original words & footnotes).
- **`msb`** — Majority Standard Bible (66-book canon; Byzantine/Majority Text NT).
- **`brenton`** — Brenton's Septuagint (English OT + Apocrypha only, LXX versification; footnotes).
- **`wlc`** — Westminster Leningrad Codex (Hebrew Old Testament only; NT/AP references return no results; word-study tagged).
- **`lxx`** — Greek Septuagint (Polytonic Greek OT + Apocrypha only, LXX versification).
- **`tcgnt`** — Text-Critical Greek New Testament (NT only; word-study tagged & textual apparatus footnotes).
- **`sblgnt`** — SBL Greek New Testament (NT only; word-study tagged & textual apparatus footnotes).

Use `list_translations` if the requested translation is unknown.

## Grounding rule

Quote only text returned by the tools. If a tool errors or returns no results, say so; do not substitute remembered Scripture.
