import {
  McpServer,
  type GetPromptResult,
  type ToolAnnotations,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import {
  formatToolError,
  isApiError as isError,
  type FetchApi,
} from "./api-client.ts";
import { BIBLE_READER_HTML } from "./bible-reader-html.ts";
import { readerStructuredContent } from "./translation-utils.ts";

// =============================================================================
// Types
// =============================================================================

interface Translation {
  id: string;
  name: string;
  language?: string;
}

interface VerseWordPart {
  surface: string;
  lemma?: string;
  strong?: string;
  morph?: string;
  gloss?: string;
}

interface VerseWord {
  surface: string;
  lemma?: string;
  strong?: string;
  morph?: string;
  gloss?: string;
  parts?: VerseWordPart[];
}

interface LexiconEntry {
  strong: string;
  lemma: string;
  language: string;
  transliteration?: string;
  pronunciation?: string;
  partOfSpeech?: string;
  gloss?: string;
  definition?: string;
  occurrences?: number;
}

interface AttributionEntry {
  id?: string;
  name: string;
  license?: string;
  url?: string;
}

interface SingleLexiconResponse extends LexiconEntry {
  attribution?: AttributionEntry[];
}

interface BatchLexiconResponse {
  entries: Record<string, LexiconEntry>;
  attribution?: AttributionEntry[];
}

interface Verse {
  book: string;
  book_name: string;
  chapter: number;
  verse: number;
  text: string;
  segments?: Array<{ text: string; speaker: "jesus" | "narrator" }>;
  words?: VerseWord[];
  reference?: string;
}

interface VerseResponse {
  reference: string;
  translation: Translation;
  verses: Verse[];
  text: string;
}

interface SearchResponse {
  query: string;
  translation: string;
  total: number;
  total_capped?: boolean;
  results: Verse[];
}

interface Book {
  id: string;
  name: string;
  testament: string;
  chapters: number;
  aliases: string[];
}

interface TranslationInfo {
  id: string;
  name: string;
  language: string;
  license: string;
  description: string;
}

interface ChapterResponse {
  book: { id: string; name: string; testament: "OT" | "NT" | "AP" };
  chapter: number;
  translation: Translation;
  verses: Array<Pick<Verse, "verse" | "text" | "segments" | "words">>;
  verse_count: number;
  lexicon?: Record<string, LexiconEntry>;
  attribution?: AttributionEntry[];
  navigation: {
    previous: { book: string; chapter: number; testament: "OT" | "NT" | "AP" } | null;
    next: { book: string; chapter: number; testament: "OT" | "NT" | "AP" } | null;
  };
}

// =============================================================================
// Module-level Constants, Schemas & Tool Metadata (allocated once per isolate)
// =============================================================================

export const SERVER_VERSION = "2.2.0";
export const BIBLE_READER_RESOURCE_URI = "ui://bible/reader.html";

export const TRANSLATION_DESCRIPTION =
  "Translation ID: 'web' (World English Bible, default), 'kjv' (King James Version), 'bsb' (Berean Standard Bible, 66-book canon), 'wlc' (Westminster Leningrad Codex — Hebrew Old Testament only; NT references return no results), 'tcgnt' (Text-Critical Greek NT — NT only), 'sblgnt' (SBL Greek NT — NT only), or any available translation from list_translations";

const TESTAMENT_LABELS: Record<string, string> = {
  OT: "Old Testament",
  NT: "New Testament",
  AP: "Apocrypha",
};

const TESTAMENT_HEADERS: Record<string, string> = {
  OT: "📜 OLD TESTAMENT",
  NT: "✝️ NEW TESTAMENT",
  AP: "📚 APOCRYPHA",
};

const READ_ONLY_IDEMPOTENT_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const READ_ONLY_NON_IDEMPOTENT_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

const BIBLE_READER_CSP = {
  resourceDomains: [
    "https://unpkg.com",
    "https://fonts.googleapis.com",
    "https://fonts.gstatic.com",
  ],
  connectDomains: [
    "https://fonts.googleapis.com",
    "https://fonts.gstatic.com",
  ],
};

const translationSchema = z
  .preprocess(
    (val) => (typeof val === "string" ? val.trim().toLowerCase() : val),
    z.string().optional()
  )
  .describe(TRANSLATION_DESCRIPTION);

const testamentFilterSchema = z
  .preprocess(
    (val) => (typeof val === "string" ? val.trim().toUpperCase() : val),
    z.enum(["OT", "NT", "AP"]).optional()
  )
  .describe("Filter by testament: OT (Old), NT (New), AP (Apocrypha)");

const searchTestamentSchema = z
  .preprocess(
    (val) => (typeof val === "string" ? val.replace(/\s+/g, "").toUpperCase() : val),
    z.enum(["OT", "NT", "AP", "OT,NT"]).optional()
  )
  .describe(
    "Filter by testament: OT (Old), NT (New), AP (Apocrypha), or OT,NT (66-book canon excluding Apocrypha)"
  );

const listBooksTestamentSchema = z
  .preprocess(
    (val) => (typeof val === "string" ? val.trim().toUpperCase() : val),
    z.enum(["OT", "NT", "AP", "ALL"]).optional()
  )
  .describe("Filter: OT (Old Testament), NT (New Testament), AP (Apocrypha), all (default)");

const GET_CROSS_REFERENCES_SCHEMA = {
  reference: z.string().min(1).describe("Single verse, e.g. John 3:16 or Jude 5"),
  translation: translationSchema,
  limit: z.number().int().min(1).max(25).optional().describe("Results (default 10)"),
};

const GET_VERSE_SCHEMA = {
  reference: z
    .string()
    .min(1)
    .describe(
      "Bible reference (e.g., 'John 3:16', 'Psalm 23', 'Romans 8:28-39', 'Romans 14:14, 22-23')"
    ),
  translation: translationSchema,
};

const GET_CHAPTER_SCHEMA = {
  book: z
    .string()
    .min(1)
    .describe("Book name, abbreviation, or ID (e.g., 'Genesis', 'Gen', 'GEN')"),
  chapter: z.number().int().positive().describe("Chapter number (1-indexed integer)"),
  translation: translationSchema,
  include_words: z
    .boolean()
    .optional()
    .describe(
      "Include per-word Strong's numbers, lemmas, morphology, glosses, and lexicon definitions for tagged original-language editions (wlc, tcgnt, sblgnt)"
    ),
};

const COMPARE_TRANSLATIONS_SCHEMA = {
  reference: z
    .string()
    .min(1)
    .describe("Bible reference to compare (e.g., 'John 3:16', 'Romans 8:28-30', 'Psalm 23:1')"),
  translations: z
    .array(
      z.preprocess(
        (val) => (typeof val === "string" ? val.trim().toLowerCase() : val),
        z.string().min(1)
      )
    )
    .min(2)
    .max(6)
    .optional()
    .describe(
      "List of 2 to 6 translation IDs to compare side by side (default: ['bsb', 'web', 'kjv']). " +
        TRANSLATION_DESCRIPTION
    ),
};

const SEARCH_MAX_QUERY_LENGTH = 500;
const SEARCH_DEFAULT_LIMIT = 20;
const SEARCH_RESULT_WINDOW = 1000;

const SEARCH_BIBLE_SCHEMA = {
  query: z
    .string()
    .min(1)
    .max(SEARCH_MAX_QUERY_LENGTH)
    .describe("Search term or phrase (English, Hebrew, or Greek; max 500 characters)"),
  book: z
    .string()
    .optional()
    .describe("Filter by book code (e.g., 'GEN', 'ROM', 'PSA')"),
  testament: searchTestamentSchema,
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Max results to return (default: 20, max: 100)"),
  offset: z
    .number()
    .int()
    .min(0)
    .max(999)
    .optional()
    .describe("Number of matching results to skip for pagination (default: 0, window max: 1000)"),
  translation: translationSchema,
};

const LOOKUP_LEXICON_SCHEMA = {
  id: z
    .string()
    .min(1)
    .optional()
    .describe("Single Strong's lexicon ID (e.g., 'G25', 'G2316', 'H7225', 'H1254A')"),
  ids: z
    .array(z.string().min(1))
    .min(1)
    .max(50)
    .optional()
    .describe("Batch of 1 to 50 Strong's lexicon IDs (e.g., ['G25', 'G2889', 'H7225'])"),
};

const LIST_BOOKS_SCHEMA = {
  testament: listBooksTestamentSchema,
};

const GET_RANDOM_VERSE_SCHEMA = {
  translation: translationSchema,
  book: z
    .string()
    .optional()
    .describe("Filter by book code (e.g., 'PSA', 'PRO', 'ROM')"),
  testament: testamentFilterSchema,
};

const READ_BIBLE_SCHEMA = {
  reference: z
    .string()
    .min(1)
    .describe(
      "Bible reference - verse (John 3:16), range (Romans 8:28-39), chapter (Genesis 1), or comma-separated (Romans 14:14, 22-23)"
    ),
  translation: translationSchema,
};

const DAILY_VERSE_PROMPT_SCHEMA = {
  testament: testamentFilterSchema,
  translation: translationSchema,
};

const STUDY_PASSAGE_PROMPT_SCHEMA = {
  reference: z
    .string()
    .describe("Bible reference (e.g., 'Romans 8:28-39', 'Psalm 23')"),
  translation: translationSchema,
};

const TOPICAL_SEARCH_PROMPT_SCHEMA = {
  topic: z.string().describe("Topic to search (e.g., 'forgiveness', 'faith', 'love')"),
  testament: testamentFilterSchema,
  translation: translationSchema,
};

const DEFAULT_COMPARE_TRANSLATIONS = ["bsb", "web", "kjv"] as const;

// =============================================================================
// Helpers
// =============================================================================

const SINGLE_CHAPTER_BOOK_KEYS = new Set([
  "obadiah", "obad", "ob", "oba",
  "philemon", "phlm", "phm", "philem", "pm",
  "2john", "2jn", "2jo", "2jhn", "iijohn", "iijn",
  "3john", "3jn", "3jo", "3jhn", "iiijohn", "iiijn",
  "jude", "jud", "jd",
  "prayerofmanasseh", "manasseh", "prman", "man",
  "letterofjeremiah", "epjer", "lje",
  "prayerofazariah", "s3y",
  "susanna", "sus",
  "belandthedragon", "bel",
]);

/**
 * Detect whether a reference is a single chapter reference (e.g., "Genesis 1",
 * "Psalm 23", "1 John 3") vs a verse, range, or comma-separated reference
 * (e.g., "John 3:16", "Jude 5", "Psalm 23, 24", "Romans 8:28-39").
 */
export function isChapterReference(
  reference: string
): { isChapter: boolean; book?: string; chapter?: number } {
  const normalized = reference.trim();

  // Colons indicate verse-level refs; commas indicate multi-reference lists (e.g. "Psalm 23, 24")
  if (normalized.includes(":") || normalized.includes(",")) {
    return { isChapter: false };
  }

  const match = normalized.match(/^(.+?)\s+(\d+)$/);
  if (match) {
    const book = match[1].trim();
    const chapter = Number.parseInt(match[2], 10);
    if (Number.isInteger(chapter) && chapter > 0) {
      const bookKey = book.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (chapter > 1 && SINGLE_CHAPTER_BOOK_KEYS.has(bookKey)) {
        return { isChapter: false };
      }
      return { isChapter: true, book, chapter };
    }
  }

  return { isChapter: false };
}

function formatLexiconEntry(entry: LexiconEntry): string {
  const translit = entry.transliteration ? ` (${entry.transliteration})` : "";
  const lines = [`📘 ${entry.strong} — ${entry.lemma}${translit}`];

  const meta: string[] = [];
  if (entry.language) meta.push(`Language: ${entry.language}`);
  if (entry.partOfSpeech) meta.push(`POS: ${entry.partOfSpeech}`);
  if (entry.pronunciation) meta.push(`Pronunciation: ${entry.pronunciation}`);
  if (entry.occurrences !== undefined) meta.push(`Occurrences: ${entry.occurrences}`);
  if (meta.length > 0) lines.push(meta.join(" | "));

  if (entry.gloss) lines.push(`Gloss: ${entry.gloss}`);
  if (entry.definition) lines.push(`Definition: ${entry.definition}`);

  return lines.join("\n");
}

function formatWordStudyLine(word: VerseWord): string {
  const meta = [word.lemma, word.strong, word.morph].filter(Boolean).join(", ");
  const gloss = word.gloss ? ` "${word.gloss}"` : "";
  const base = meta ? `${word.surface} [${meta}]${gloss}` : `${word.surface}${gloss}`;
  if (word.parts && word.parts.length > 0) {
    const parts = word.parts
      .map((p) => {
        const pMeta = [p.strong, p.morph].filter(Boolean).join(",");
        const pGloss = p.gloss ? ` "${p.gloss}"` : "";
        return `${p.surface}${pMeta ? `(${pMeta})` : ""}${pGloss}`;
      })
      .join(" + ");
    return `${base} {${parts}}`;
  }
  return base;
}

// =============================================================================
// MCP Server Factory (new instance per request to avoid cross-client data leaks)
// =============================================================================
export function createServer(fetchApi: FetchApi) {
  const server = new McpServer({
    name: "Lucet Bible MCP",
    version: SERVER_VERSION,
  });

  // ===========================================================================
  // TOOL: Get Verse
  // ===========================================================================
  server.registerTool(
    "get_cross_references",
    {
      title: "Get Cross-References",
      description: "Find vote-ranked related passages with previews for one Bible verse.",
      inputSchema: GET_CROSS_REFERENCES_SCHEMA,
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ reference, translation, limit }) => {
      const params = new URLSearchParams();
      if (translation) params.set("translation", translation);
      if (limit) params.set("limit", String(limit));
      const path = `/cross-references/${encodeURIComponent(reference)}${params.size ? "?" + params : ""}`;
      const data = await fetchApi<{
        reference: string;
        translation: string;
        references: {reference: string; text: string | null; preview_truncated: boolean}[];
        has_more: boolean;
      }>(path);
      if (isError(data)) return formatToolError(data, { reference });
      const lines = [`### ${data.reference} · ${data.translation.toUpperCase()}`, ""];
      if (data.references.length === 0) {
        lines.push("No cross-references recorded.");
      } else {
        for (const [i, item] of data.references.entries()) {
          lines.push(
            `${i + 1}. **${item.reference}** — ${item.text ?? "Preview unavailable"}${item.preview_truncated && item.text ? "…" : ""}`
          );
        }
        if (data.has_more) {
          lines.push("", "More related passages available (maximum 25 per request).");
        }
      }
      lines.push("", "[OpenBible.info](https://www.openbible.info/labs/cross-references/) · CC BY 4.0");
      return { content: [{ type: "text", text: lines.join("\n") }] };
    }
  );
  server.registerTool(
    "get_verse",
    {
      title: "Get Bible Verse",
      description: `Retrieve verse text by reference. Returns formatted text with reference and translation.

Examples: "John 3:16", "Romans 8:28-39", "Psalm 23"

Supports comma-separated references with context inheritance:
- "Romans 14:14, 22-23" (inherits book and chapter)
- "Psalm 23, 24" (inherits book)
- "Genesis 1:1, 2:3" (inherits book, new chapter)
- "John 3:16, Romans 8:28" (independent references)`,
      inputSchema: GET_VERSE_SCHEMA,
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ reference, translation }) => {
      const params = new URLSearchParams();
      if (translation) params.set("translation", translation);

      const query = params.toString();
      const path = `/verses/${encodeURIComponent(reference)}${query ? `?${query}` : ""}`;
      const data = await fetchApi<VerseResponse>(path);

      if (isError(data)) {
        return formatToolError(data, { reference });
      }

      const output = [
        `📖 ${data.reference}`,
        `Translation: ${data.translation.name}`,
        "",
        data.text,
      ].join("\n");

      return { content: [{ type: "text", text: output }] };
    }
  );

  // ===========================================================================
  // TOOL: Get Chapter
  // ===========================================================================
  server.registerTool(
    "get_chapter",
    {
      title: "Get Bible Chapter",
      description: `Get full chapter text with verse numbers, prev/next navigation hints, and optional word-study tagging (Strong's, lemmas, morphology, glosses) for original-language editions (wlc, tcgnt, sblgnt).

Examples: ("Genesis", 1), ("PSA", 23), ("JHN", 3, translation="sblgnt", include_words=true)`,
      inputSchema: GET_CHAPTER_SCHEMA,
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ book, chapter, translation, include_words }) => {
      const params = new URLSearchParams();
      if (translation) params.set("translation", translation);
      if (include_words) params.set("words", "1");

      const query = params.toString();
      const path = `/chapters/${encodeURIComponent(book)}/${chapter}${query ? `?${query}` : ""}`;
      const data = await fetchApi<ChapterResponse>(path);

      if (isError(data)) {
        return formatToolError(data, { book, chapter });
      }

      const verseLines: string[] = [];
      for (const v of data.verses) {
        verseLines.push(`${v.verse}. ${v.text}`);
        if (include_words && v.words && v.words.length > 0) {
          verseLines.push(`   Words: ${v.words.map(formatWordStudyLine).join(" | ")}`);
        }
      }

      const navParts: string[] = [];
      if (data.navigation.previous) {
        const prev = data.navigation.previous;
        const crossesTestament = prev.testament !== data.book.testament;
        const label = crossesTestament ? ` [${prev.testament}]` : "";
        navParts.push(`← ${prev.book} ${prev.chapter}${label}`);
      }
      if (data.navigation.next) {
        const next = data.navigation.next;
        const crossesTestament = next.testament !== data.book.testament;
        const label = crossesTestament ? ` [${next.testament}]` : "";
        navParts.push(`${next.book} ${next.chapter}${label} →`);
      }

      const lines = [
        `📖 ${data.book.name} ${data.chapter}`,
        `${TESTAMENT_LABELS[data.book.testament] ?? data.book.testament} | ${data.translation.name} | ${data.verse_count} verses`,
        "",
        ...verseLines,
      ];

      if (include_words && data.lexicon && Object.keys(data.lexicon).length > 0) {
        lines.push("", "Lexicon entries:");
        for (const entry of Object.values(data.lexicon)) {
          const gloss = entry.gloss ? ` — ${entry.gloss}` : "";
          const translit = entry.transliteration ? ` (${entry.transliteration})` : "";
          lines.push(`• ${entry.strong} ${entry.lemma}${translit}${gloss}`);
        }
      }

      if (include_words && data.attribution && data.attribution.length > 0) {
        lines.push("", `Sources: ${data.attribution.map((a) => a.name).join("; ")}`);
      }

      lines.push(
        "",
        `Navigation: ${navParts.join(" | ") || "End of " + (TESTAMENT_LABELS[data.book.testament] ?? data.book.testament)}`
      );

      return { content: [{ type: "text", text: lines.join("\n") }] };
    }
  );

  // ===========================================================================
  // TOOL: Compare Translations
  // ===========================================================================
  server.registerTool(
    "compare_translations",
    {
      title: "Compare Bible Translations",
      description: `Compare the same Bible verse or passage across 2 to 6 translations in parallel in a single call.

Examples: ("John 3:16", ["bsb", "web", "kjv", "sblgnt"]), ("Genesis 1:1", ["bsb", "kjv", "wlc"])`,
      inputSchema: COMPARE_TRANSLATIONS_SCHEMA,
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ reference, translations }) => {
      const requested = Array.from(
        new Set(translations && translations.length > 0 ? translations : DEFAULT_COMPARE_TRANSLATIONS)
      );
      if (requested.length < 2) {
        return formatToolError({
          error: "Provide at least 2 distinct translations to compare.",
        });
      }

      const encodedRef = encodeURIComponent(reference);
      const results = await Promise.all(
        requested.map(async (tid) => {
          const params = new URLSearchParams({ translation: tid });
          const data = await fetchApi<VerseResponse>(`/verses/${encodedRef}?${params.toString()}`);
          return { tid, data };
        })
      );

      const successes = results.filter((r) => !isError(r.data));
      if (successes.length === 0) {
        const firstErr = results[0].data;
        return formatToolError(
          isError(firstErr) ? firstErr : { error: `Could not find passage: ${reference}` },
          { reference }
        );
      }

      const canonicalRef = (successes[0].data as VerseResponse).reference;
      const lines = [`📖 ${canonicalRef} — Translation Comparison`, ""];

      for (const { tid, data } of results) {
        if (isError(data)) {
          lines.push(`• ${tid.toUpperCase()}: Unavailable (${data.error})`);
          lines.push("");
        } else {
          lines.push(`• ${data.translation.id.toUpperCase()} (${data.translation.name})`);
          lines.push(data.text);
          lines.push("");
        }
      }

      return { content: [{ type: "text", text: lines.join("\n").trim() }] };
    }
  );

  // ===========================================================================
  // TOOL: Search Bible
  // ===========================================================================
  server.registerTool(
    "search_bible",
    {
      title: "Search Bible",
      description: `Full-text search across English, Hebrew (WLC), and Greek (TCGNT, SBLGNT) Scripture. Diacritics are folded automatically for Hebrew and Greek queries.

Examples: "love", "faith" in Romans, "peace" in OT,NT, "אלהים" in wlc, "κοσμον" in sblgnt`,
      inputSchema: SEARCH_BIBLE_SCHEMA,
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ query, book, testament, limit, offset, translation }) => {
      if (query.trim().length === 0) {
        return formatToolError({ error: "Search query must not be empty." });
      }
      if (query.length > SEARCH_MAX_QUERY_LENGTH) {
        return formatToolError({
          error: `Query too long (max ${SEARCH_MAX_QUERY_LENGTH} characters).`,
        });
      }

      const effectiveLimit = limit ?? SEARCH_DEFAULT_LIMIT;
      const effectiveOffset = offset ?? 0;
      if (effectiveOffset + effectiveLimit > SEARCH_RESULT_WINDOW) {
        return formatToolError({
          error: `offset + limit must not exceed ${SEARCH_RESULT_WINDOW} (got offset=${effectiveOffset}, limit=${effectiveLimit}).`,
        });
      }

      const params = new URLSearchParams({ q: query });
      if (book) params.set("book", book);
      if (testament) params.set("testament", testament);
      if (limit) params.set("limit", String(limit));
      if (offset !== undefined) params.set("offset", String(offset));
      if (translation) params.set("translation", translation);

      const data = await fetchApi<SearchResponse>(`/search?${params.toString()}`);

      if (isError(data)) {
        return formatToolError(data, { query });
      }

      if (data.total === 0) {
        return {
          content: [{ type: "text", text: `No results found for "${query}"` }],
        };
      }

      const foundSummary = data.total_capped
        ? `Found: ${data.total}+ results (capped at ${data.total}; showing ${data.results.length})`
        : `Found: ${data.total} results (showing ${data.results.length})`;

      const lines = [`🔍 Search: "${data.query}"`, foundSummary, ""];

      for (const verse of data.results) {
        lines.push(`📖 ${verse.reference}`);
        lines.push(verse.text);
        lines.push("");
      }

      return { content: [{ type: "text", text: lines.join("\n").trim() }] };
    }
  );

  // ===========================================================================
  // TOOL: Lookup Lexicon
  // ===========================================================================
  server.registerTool(
    "lookup_lexicon",
    {
      title: "Lookup Greek/Hebrew Lexicon",
      description: `Look up Greek (G*) or Hebrew (H*) Strong's dictionary entries by single ID or batch of up to 50 IDs. Returns lemma, transliteration, pronunciation, part of speech, gloss, definition, and occurrence count.

Examples: id="G25", id="H7225", ids=["G25", "G2316", "G2889"]`,
      inputSchema: LOOKUP_LEXICON_SCHEMA,
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ id, ids }) => {
      const rawIds: string[] = [];
      if (id) rawIds.push(id);
      if (ids) rawIds.push(...ids);

      const normalized = Array.from(
        new Set(rawIds.map((entry) => entry.trim().toUpperCase()).filter(Boolean))
      );

      if (normalized.length === 0) {
        return formatToolError({
          error: "Provide at least one Strong's lexicon ID via 'id' or 'ids' (e.g., 'G25' or 'H7225').",
        });
      }

      if (normalized.length === 1) {
        const singleId = normalized[0];
        const data = await fetchApi<SingleLexiconResponse>(
          `/lexicon/${encodeURIComponent(singleId)}`
        );
        if (isError(data)) {
          return formatToolError(data, { lexiconId: singleId });
        }

        const lines = [formatLexiconEntry(data)];
        if (data.attribution && data.attribution.length > 0) {
          lines.push(
            "",
            `Sources: ${data.attribution.map((a) => a.name).join("; ")}`
          );
        }
        return { content: [{ type: "text", text: lines.join("\n") }] };
      }

      const params = new URLSearchParams({ ids: normalized.join(",") });
      const data = await fetchApi<BatchLexiconResponse>(`/lexicon?${params.toString()}`);
      if (isError(data)) {
        return formatToolError(data, { lexiconId: normalized.join(", ") });
      }

      const foundEntries = Object.values(data.entries ?? {});
      if (foundEntries.length === 0) {
        return formatToolError(
          { error: "not found" },
          { lexiconId: normalized.join(", ") }
        );
      }

      const lines = foundEntries.map(formatLexiconEntry);
      const missing = normalized.filter((reqId) => !(reqId in data.entries));
      if (missing.length > 0) {
        lines.push(`Not found: ${missing.join(", ")}`);
      }
      if (data.attribution && data.attribution.length > 0) {
        lines.push(`Sources: ${data.attribution.map((a) => a.name).join("; ")}`);
      }

      return { content: [{ type: "text", text: lines.join("\n\n") }] };
    }
  );

  // ===========================================================================
  // TOOL: List Books
  // ===========================================================================
  server.registerTool(
    "list_books",
    {
      title: "List Bible Books",
      description: "List all books of the Bible with chapter counts. Can filter by testament.",
      inputSchema: LIST_BOOKS_SCHEMA,
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ testament }) => {
      const params = testament && testament !== "ALL" ? `?testament=${testament}` : "";
      const data = await fetchApi<Book[]>(`/books${params}`);

      if (isError(data)) {
        return formatToolError(
          data,
          testament && testament !== "ALL" ? { testament } : undefined
        );
      }

      const grouped: Record<string, Book[]> = {};
      for (const book of data) {
        if (!grouped[book.testament]) grouped[book.testament] = [];
        grouped[book.testament].push(book);
      }

      const lines: string[] = [];
      for (const [key, books] of Object.entries(grouped)) {
        lines.push(TESTAMENT_HEADERS[key] || key);
        lines.push("─".repeat(40));
        for (const book of books) {
          lines.push(`${book.id.padEnd(4)} ${book.name} (${book.chapters} ch)`);
        }
        lines.push("");
      }

      return { content: [{ type: "text", text: lines.join("\n").trim() }] };
    }
  );

  // ===========================================================================
  // TOOL: List Translations
  // ===========================================================================
  server.registerTool(
    "list_translations",
    {
      title: "List Bible Translations",
      description:
        "List all available Bible translations (WEB, KJV, BSB, WLC Hebrew OT, TCGNT Greek NT, SBLGNT Greek NT).",
      inputSchema: {},
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
    },
    async () => {
      const data = await fetchApi<TranslationInfo[]>("/translations");

      if (isError(data)) {
        return formatToolError(data);
      }

      const lines = ["📚 AVAILABLE TRANSLATIONS", "─".repeat(40), ""];

      for (const t of data) {
        lines.push(`• ${t.id.toUpperCase()} - ${t.name}`);
        lines.push(`  ${t.description}`);
        lines.push(`  Language: ${t.language} | License: ${t.license}`);
        lines.push("");
      }

      return { content: [{ type: "text" as const, text: lines.join("\n").trim() }] };
    }
  );

  // ===========================================================================
  // TOOL: Get Random Verse
  // ===========================================================================
  server.registerTool(
    "get_random_verse",
    {
      title: "Get Random Bible Verse",
      description: `Get a random verse for inspiration. Returns verse text with reference.

Filters: book="PSA" (Psalms only), testament="NT" (New Testament only)`,
      inputSchema: GET_RANDOM_VERSE_SCHEMA,
      annotations: READ_ONLY_NON_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ translation, book, testament }) => {
      const params = new URLSearchParams();
      if (translation) params.set("translation", translation);
      if (book) params.set("book", book);
      if (testament) params.set("testament", testament);

      const query = params.toString();
      const data = await fetchApi<VerseResponse>(`/random${query ? `?${query}` : ""}`);

      if (isError(data)) {
        return formatToolError(data, { book, testament });
      }

      const output = [
        `🎲 Random Verse`,
        "",
        `📖 ${data.reference}`,
        `Translation: ${data.translation.name}`,
        "",
        data.text,
      ].join("\n");

      return { content: [{ type: "text", text: output }] };
    }
  );

  // ===========================================================================
  // PROMPT: Daily Verse
  // ===========================================================================
  server.registerPrompt(
    "daily-verse",
    {
      title: "Daily Verse",
      description: "Get a random verse with reflection prompts for your day",
      argsSchema: DAILY_VERSE_PROMPT_SCHEMA,
    },
    ({ testament, translation }): GetPromptResult => {
      const testamentText =
        testament === "OT"
          ? " from the Old Testament"
          : testament === "NT"
            ? " from the New Testament"
            : testament === "AP"
              ? " from the Apocrypha"
              : "";
      const translationText = translation ? ` in ${translation.toUpperCase()}` : "";

      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Get me a random verse${testamentText}${translationText} for today.

Please:
1. Display the complete verse in a blockquote with the reference and translation
2. Share a brief reflection on its meaning
3. Suggest one way I might apply it today`,
            },
          },
        ],
      };
    }
  );

  // ===========================================================================
  // PROMPT: Study Passage
  // ===========================================================================
  server.registerPrompt(
    "study-passage",
    {
      title: "Study a Passage",
      description: "Deep dive into a Bible passage with context and analysis",
      argsSchema: STUDY_PASSAGE_PROMPT_SCHEMA,
    },
    ({ reference, translation }): GetPromptResult => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `I want to study ${reference}${translation ? ` in ${translation.toUpperCase()}` : ""}.

Please:
1. Display the complete passage text in a blockquote, with verse numbers
2. Explain the historical and literary context
3. Highlight key themes and important words
4. Share how this passage connects to other parts of Scripture
5. Suggest questions for personal reflection`,
          },
        },
      ],
    })
  );

  // ===========================================================================
  // PROMPT: Topical Search
  // ===========================================================================
  server.registerPrompt(
    "topical-search",
    {
      title: "Topical Search",
      description: "Find and explore verses on a specific topic",
      argsSchema: TOPICAL_SEARCH_PROMPT_SCHEMA,
    },
    ({ topic, testament, translation }): GetPromptResult => {
      const testamentText =
        testament === "OT"
          ? " in the Old Testament"
          : testament === "NT"
            ? " in the New Testament"
            : testament === "AP"
              ? " in the Apocrypha"
              : "";
      const translationText = translation
        ? ` using the ${translation.toUpperCase()} translation`
        : "";

      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Search the Bible for verses about "${topic}"${testamentText}${translationText}.

Please:
1. Find relevant verses using the search tool
2. Display each verse in full with its reference in a blockquote
3. Group them by theme or book if helpful
4. Briefly explain how each verse relates to the topic`,
            },
          },
        ],
      };
    }
  );

  // ===========================================================================
  // MCP APP: Interactive Bible Reader
  // ===========================================================================
  registerAppTool(
    server,
    "read_bible",
    {
      title: "Bible Reader",
      description: `Open Scripture in an interactive reader with navigation and translation toggle.

Supports: verses ("John 3:16"), ranges ("Romans 8:28-39"), chapters ("Genesis 1"), comma-separated ("Romans 14:14, 22-23")`,
      inputSchema: READ_BIBLE_SCHEMA,
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
      _meta: {
        ui: {
          resourceUri: BIBLE_READER_RESOURCE_URI,
          csp: BIBLE_READER_CSP,
        },
      },
    },
    async (args: { reference: string; translation?: string }) => {
      const { reference, translation = "web" } = args;
      const params = new URLSearchParams();
      params.set("translation", translation.toLowerCase());
      params.set("segments", "1");

      const chapterInfo = isChapterReference(reference);

      if (chapterInfo.isChapter && chapterInfo.book && chapterInfo.chapter) {
        const path = `/chapters/${encodeURIComponent(chapterInfo.book)}/${chapterInfo.chapter}?${params.toString()}`;
        const data = await fetchApi<ChapterResponse>(path);

        if (isError(data)) {
          return formatToolError(
            data,
            { book: chapterInfo.book, chapter: chapterInfo.chapter },
            { includeStructuredContent: true }
          );
        }

        const verseLines = data.verses.map((v) => `${v.verse}. ${v.text}`);
        const textOutput = [
          `📖 ${data.book.name} ${data.chapter}`,
          `Translation: ${data.translation.name}`,
          "",
          ...verseLines,
        ].join("\n");

        return {
          content: [{ type: "text" as const, text: textOutput }],
          structuredContent: readerStructuredContent(
            {
              viewType: "chapter",
              reference: `${data.book.name} ${data.chapter}`,
              book: data.book,
              chapter: data.chapter,
              verses: data.verses,
              navigation: data.navigation,
            },
            data.translation
          ),
        };
      } else {
        const path = `/verses/${encodeURIComponent(reference)}?${params.toString()}`;
        const data = await fetchApi<VerseResponse>(path);

        if (isError(data)) {
          return formatToolError(data, { reference }, { includeStructuredContent: true });
        }

        const textOutput = [
          `📖 ${data.reference}`,
          `Translation: ${data.translation.name}`,
          "",
          data.text,
        ].join("\n");

        const firstVerse = data.verses[0];
        const chapterContext = firstVerse
          ? {
              book: firstVerse.book,
              bookName: firstVerse.book_name,
              chapter: firstVerse.chapter,
            }
          : null;

        return {
          content: [{ type: "text" as const, text: textOutput }],
          structuredContent: readerStructuredContent(
            {
              viewType: "verses",
              reference: data.reference,
              verses: data.verses.map((verse) => ({
                verse: verse.verse,
                text: verse.text,
                segments: verse.segments,
              })),
              chapterContext,
            },
            data.translation
          ),
        };
      }
    }
  );

  registerAppResource(
    server,
    "Bible Reader",
    BIBLE_READER_RESOURCE_URI,
    { mimeType: RESOURCE_MIME_TYPE },
    async () => ({
      contents: [
        {
          uri: BIBLE_READER_RESOURCE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: BIBLE_READER_HTML,
          _meta: {
            ui: {
              csp: BIBLE_READER_CSP,
            },
          },
        },
      ],
    })
  );

  return server;
}
