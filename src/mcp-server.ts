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
  getApiErrorHttpStatus,
  getCrossReferences,
  getLexiconOccurrences,
  isApiError as isError,
  type CrossReferencesResponse,
  type FetchApi,
  type LexiconOccurrencesResponse,
} from "./api-client.ts";
import { BIBLE_READER_HTML } from "./bible-reader-html.ts";
import {
  COMPARE_MAX_TRANSLATIONS,
  COMPARE_MIN_TRANSLATIONS,
  CONCORDANCE_MAX_LIMIT,
  CONCORDANCE_MAX_OFFSET,
  CONCORDANCE_MAX_WINDOW,
  CROSS_REF_MAX_LIMIT,
  CROSS_REF_MAX_OFFSET,
  SINGLE_CHAPTER_BOOK_IDS,
  normalizeLexiconId,
  type CompareVersesApiResponse,
  type LexiconEntry,
  type TextDirection,
  type TranslationApiResponse,
  type VerseFootnote,
  type VerseSegment,
  type VerseWord,
  type WordPart,
} from "./scripture-contracts.ts";
import {
  readerStructuredContent,
  resolveTranslationDirection,
  resolveTranslationScript,
} from "./translation-utils.ts";

// =============================================================================
// Types
// =============================================================================

interface Translation {
  id: string;
  name: string;
  language?: string;
  direction?: TextDirection;
  script?: string;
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
  segments?: VerseSegment[];
  words?: VerseWord[];
  footnotes?: VerseFootnote[];
  reference?: string;
}

interface VerseResponse {
  reference: string;
  translation: Translation;
  verses: Verse[];
  text: string;
  lexicon?: Record<string, LexiconEntry>;
  attribution?: AttributionEntry[];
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
  aliases?: string[];
}

interface TranslationInfo
  extends Partial<Omit<TranslationApiResponse, "id" | "name" | "language">> {
  id: string;
  name: string;
  language: string;
}

interface ChapterResponse {
  book: { id: string; name: string; testament: "OT" | "NT" | "AP" };
  chapter: number;
  translation: Translation;
  verses: Array<Pick<Verse, "verse" | "text" | "segments" | "words" | "footnotes">>;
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
  "Translation ID: 'web' (World English Bible, default; OT/NT/AP), 'kjv' (King James Version; OT/NT/AP), 'bsb' (Berean Standard Bible, 66-book canon; aligned English-to-original words & footnotes), 'msb' (Majority Standard Bible, 66-book canon; Byzantine/Majority Text NT), 'brenton' (Brenton's English Septuagint; OT/AP only, LXX versification), 'wlc' (Westminster Leningrad Codex — Hebrew Old Testament only; NT references return no results), 'lxx' (Greek Septuagint; OT/AP only, LXX versification), 'tcgnt' (Text-Critical Greek NT — NT only), 'sblgnt' (SBL Greek NT — NT only), or any available translation from list_translations";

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
    "https://fonts.googleapis.com",
    "https://fonts.gstatic.com",
  ],
  connectDomains: [
    "https://fonts.googleapis.com",
    "https://fonts.gstatic.com",
  ],
};

/** Upper bounds for free-text inputs; twenty comma-separated reference segments fit in 500. */
const REFERENCE_MAX_LENGTH = 500;
const BOOK_MAX_LENGTH = 64;
const TRANSLATION_ID_MAX_LENGTH = 32;
const LEXICON_ID_MAX_LENGTH = 32;
const TOPIC_MAX_LENGTH = 200;

const translationSchema = z
  .preprocess(
    (val) => (typeof val === "string" ? val.trim().toLowerCase() : val),
    z.string().max(TRANSLATION_ID_MAX_LENGTH).optional()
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
    z.enum(["OT", "NT", "AP", "OT,NT", "OT,AP"]).optional()
  )
  .describe(
    "Filter by testament: OT (Old), NT (New), AP (Apocrypha), OT,NT (66-book canon excluding Apocrypha), or OT,AP (Old Testament and Apocrypha, e.g. Septuagint/Brenton/LXX)"
  );

const listBooksTestamentSchema = z
  .preprocess(
    (val) => (typeof val === "string" ? val.replace(/\s+/g, "").toUpperCase() : val),
    z.enum(["OT", "NT", "AP", "OT,NT", "OT,AP", "ALL"]).optional()
  )
  .describe(
    "Filter: OT (Old Testament), NT (New Testament), AP (Apocrypha), OT,NT (66-book canon), OT,AP (Septuagint / Brenton / LXX canon), or all (default)"
  );

const includeWordsSchema = z
  .boolean()
  .optional()
  .describe(
    "Include per-word Strong's numbers, original/lemma forms, morphology, glosses, and lexicon definitions for tagged editions: aligned English-to-original word study on 'bsb', or original-language tagging on 'wlc', 'tcgnt', and 'sblgnt' (default: false)"
  );

const includeFootnotesSchema = z
  .boolean()
  .optional()
  .describe(
    "Include translator notes and textual apparatus footnotes when available for the edition (e.g., 'bsb', 'web', 'kjv', 'brenton', 'tcgnt', 'sblgnt'; default: false)"
  );

const refVersificationSchema = z
  .preprocess(
    (val) => {
      if (typeof val !== "string") return val;
      const trimmed = val.trim().toLowerCase();
      return trimmed === "" ? undefined : trimmed;
    },
    z.enum(["english", "wlc"]).optional()
  )
  .describe(
    "Versification system of the input reference: 'english' (default, BSB/WEB/KJV) or 'wlc' (Hebrew Masoretic numbering, e.g. 'Psalm 51:3' or 'Joel 3:1')."
  );

const GET_CROSS_REFERENCES_SCHEMA = {
  reference: z
    .string()
    .min(1)
    .max(REFERENCE_MAX_LENGTH)
    .describe(
      "Single verse in English versification by default (e.g., 'John 3:16', 'Psalm 51:1', 'Jude 5'). Pass ref_versification='wlc' when supplying a Masoretic Hebrew (WLC) reference."
    ),
  translation: translationSchema,
  limit: z
    .number()
    .int()
    .min(1)
    .max(CROSS_REF_MAX_LIMIT)
    .optional()
    .describe("Max related passages to return per page (1-25, default: 10)"),
  offset: z
    .number()
    .int()
    .min(0)
    .max(CROSS_REF_MAX_OFFSET)
    .optional()
    .describe("Number of ranked cross-references to skip for pagination (0-100, default: 0)"),
  ref_versification: refVersificationSchema,
};

const GET_VERSE_SCHEMA = {
  reference: z
    .string()
    .min(1)
    .max(REFERENCE_MAX_LENGTH)
    .describe(
      "Bible reference (e.g., 'John 3:16', 'Psalm 23', 'Romans 8:28-39', 'Romans 14:14, 22-23')"
    ),
  translation: translationSchema,
  include_words: includeWordsSchema,
  include_footnotes: includeFootnotesSchema,
};

const GET_CHAPTER_SCHEMA = {
  book: z
    .string()
    .min(1)
    .max(BOOK_MAX_LENGTH)
    .describe("Book name, abbreviation, or ID (e.g., 'Genesis', 'Gen', 'GEN')"),
  chapter: z.number().int().positive().max(200).describe("Chapter number (1-indexed integer)"),
  translation: translationSchema,
  include_words: includeWordsSchema,
  include_footnotes: includeFootnotesSchema,
};

const COMPARE_TRANSLATIONS_SCHEMA = {
  reference: z
    .string()
    .min(1)
    .max(REFERENCE_MAX_LENGTH)
    .describe("Bible reference to compare (e.g., 'John 3:16', 'Romans 8:28-30', 'Psalm 23:1')"),
  translations: z
    .array(
      z.preprocess(
        (val) => (typeof val === "string" ? val.trim().toLowerCase() : val),
        z.string().min(1).max(TRANSLATION_ID_MAX_LENGTH)
      )
    )
    .min(COMPARE_MIN_TRANSLATIONS)
    .max(COMPARE_MAX_TRANSLATIONS)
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
    .max(BOOK_MAX_LENGTH)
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

const LOOKUP_LEXICON_MAX_IDS = 50;

const LOOKUP_LEXICON_SCHEMA = {
  id: z
    .string()
    .min(1)
    .max(LEXICON_ID_MAX_LENGTH)
    .optional()
    .describe("Single Strong's lexicon ID (e.g., 'G25', 'G2316', 'H7225', 'H1254A')"),
  ids: z
    .array(z.string().min(1).max(LEXICON_ID_MAX_LENGTH))
    .min(1)
    .max(LOOKUP_LEXICON_MAX_IDS)
    .optional()
    .describe("Batch of 1 to 50 Strong's lexicon IDs (e.g., ['G25', 'G2889', 'H7225'])"),
};

const OCCURRENCES_DEFAULT_TRANSLATION = "bsb";
const OCCURRENCES_DEFAULT_LIMIT = 20;
const OCCURRENCES_MAX_LIMIT = CONCORDANCE_MAX_LIMIT;
const OCCURRENCES_MAX_OFFSET = CONCORDANCE_MAX_OFFSET;
const OCCURRENCES_RESULT_WINDOW = CONCORDANCE_MAX_WINDOW;
const OCCURRENCES_TOP_BOOKS_LIMIT = 8;

const occurrencesTranslationSchema = z
  .preprocess(
    (val) => {
      if (typeof val !== "string") return val;
      const trimmed = val.trim().toLowerCase();
      return trimmed === "" ? undefined : trimmed;
    },
    z.string().max(TRANSLATION_ID_MAX_LENGTH).optional()
  )
  .describe(
    "Display translation ID for verse text (default: 'bsb' — Berean Standard Bible). Accepts 'bsb', 'msb', 'web', 'kjv', 'brenton', 'wlc', 'lxx', 'tcgnt', 'sblgnt', or any available translation from list_translations"
  );

const lexiconSourceSchema = z
  .preprocess(
    (val) => {
      if (typeof val !== "string") return val;
      const trimmed = val.trim().toLowerCase();
      return trimmed === "" ? undefined : trimmed;
    },
    z.enum(["wlc", "sblgnt", "tcgnt"]).optional()
  )
  .describe(
    "Original-language source edition: 'wlc' (Hebrew OT), 'sblgnt' (SBL Greek NT), or 'tcgnt' (Text-Critical Greek NT). Defaults to the standard source for the Strong's ID language."
  );

const FIND_WORD_OCCURRENCES_SCHEMA = {
  id: z
    .string()
    .min(1)
    .max(LEXICON_ID_MAX_LENGTH)
    .describe("Strong's lexicon ID (e.g., 'G25', 'G2316', 'H7225', 'H1254A')"),
  translation: occurrencesTranslationSchema,
  source: lexiconSourceSchema,
  book: z
    .preprocess(
      (val) => {
        if (typeof val !== "string") return val;
        const trimmed = val.trim();
        return trimmed === "" ? undefined : trimmed;
      },
      z.string().max(BOOK_MAX_LENGTH).optional()
    )
    .describe(
      "Optional book name, abbreviation, or ID to narrow results (e.g., 'John', 'JHN', 'Romans', 'ROM')"
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(OCCURRENCES_MAX_LIMIT)
    .optional()
    .describe("Max verses to return per page (1-50, default: 20)"),
  offset: z
    .number()
    .int()
    .min(0)
    .max(OCCURRENCES_MAX_OFFSET)
    .optional()
    .describe(
      "Number of matching verses to skip for pagination (0-975, offset + limit <= 1000, default: 0)"
    ),
};

const LIST_BOOKS_SCHEMA = {
  testament: listBooksTestamentSchema,
};

const GET_RANDOM_VERSE_SCHEMA = {
  translation: translationSchema,
  book: z
    .string()
    .max(BOOK_MAX_LENGTH)
    .optional()
    .describe("Filter by book code (e.g., 'PSA', 'PRO', 'ROM')"),
  testament: testamentFilterSchema,
};

const READ_BIBLE_SCHEMA = {
  reference: z
    .string()
    .min(1)
    .max(REFERENCE_MAX_LENGTH)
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
    .min(1)
    .max(REFERENCE_MAX_LENGTH)
    .describe("Bible reference (e.g., 'Romans 8:28-39', 'Psalm 23')"),
  translation: translationSchema,
};

const TOPICAL_SEARCH_PROMPT_SCHEMA = {
  topic: z.string().max(TOPIC_MAX_LENGTH).describe("Topic to search (e.g., 'forgiveness', 'faith', 'love')"),
  testament: testamentFilterSchema,
  translation: translationSchema,
};

const DEFAULT_COMPARE_TRANSLATIONS = ["bsb", "web", "kjv"] as const;

// =============================================================================
// Helpers
// =============================================================================

const SINGLE_CHAPTER_BOOK_KEYS = new Set([
  ...Array.from(SINGLE_CHAPTER_BOOK_IDS, (id) => id.toLowerCase()),
  "obadiah", "obad", "ob",
  "philemon", "phlm", "philem", "pm",
  "2john", "2jo", "2jhn", "iijohn", "iijn", "2ndjohn", "secondjohn",
  "3john", "3jo", "3jhn", "iiijohn", "iiijn", "3rdjohn", "thirdjohn",
  "jude", "jd",
  "prayerofmanasseh", "manasseh", "prman",
  "letterofjeremiah", "ltrjer", "epistleofjeremiah", "epjer",
  "prayerofazariah", "prazar", "songofthreeyouths", "songofthree", "songofthethreeholychildren",
  "susanna",
  "belandthedragon",
  "psalm151", "psalms151", "ps151", "addps",
]);

function isCompareVersesResponse(data: unknown): data is CompareVersesApiResponse {
  return (
    typeof data === "object" &&
    data !== null &&
    Array.isArray((data as { translations?: unknown }).translations)
  );
}

/**
 * Detect whether a reference is a single chapter reference (e.g., "Genesis 1",
 * "Psalm 23", "1 John 3", "Jude 1", "PS2 1") vs a verse, range, or comma-separated
 * reference (e.g., "John 3:16", "Jude 5", "PS2 5", "Psalm 23, 24", "Romans 8:28-39").
 *
 * For single-chapter books (Jude, Philemon, Obadiah, 2/3 John, PS2, etc.),
 * `<Book> 1` routes `read_bible` to `/chapters/<Book>/1` so the interactive reader
 * gets full chapter view + prev/next navigation, while `<Book> N` (N > 1) routes
 * to `/verses/...`. (`get_verse` always uses `/verses/...` directly.)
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

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return count === 1 ? singular : plural;
}

function formatLexiconOccurrences(data: LexiconOccurrencesResponse): string {
  const { entry } = data;
  const translit = entry.transliteration ? ` (${entry.transliteration})` : "";
  const lines: string[] = [`### ${entry.strong} — ${entry.lemma}${translit}`];

  const meta: string[] = [];
  if (entry.gloss) meta.push(`**Gloss:** ${entry.gloss}`);
  meta.push(`**Source:** ${data.source.toUpperCase()}`);
  meta.push(`**Translation:** ${data.translation.toUpperCase()}`);
  lines.push(meta.join(" · "));

  const sortedBooks = [...data.books].sort(
    (a, b) => b.occurrenceCount - a.occurrenceCount || b.verseCount - a.verseCount
  );

  if (data.bookFilter) {
    const matchedBook = data.books.find(
      (b) =>
        b.bookId.toLowerCase() === data.bookFilter!.toLowerCase() ||
        b.bookName.toLowerCase() === data.bookFilter!.toLowerCase()
    );
    const filterLabel = matchedBook?.bookName ?? data.bookFilter;
    const filteredSummary = matchedBook
      ? `${matchedBook.occurrenceCount} ${pluralize(matchedBook.occurrenceCount, "occurrence")} across ${data.filteredVerses} ${pluralize(data.filteredVerses, "verse")}`
      : `${data.filteredVerses} ${pluralize(data.filteredVerses, "verse")}`;
    lines.push(
      `**Occurrences:** ${data.totalOccurrences} total ${pluralize(data.totalOccurrences, "occurrence")} across ${data.totalVerses} ${pluralize(data.totalVerses, "verse")} (**Filtered to ${filterLabel}:** ${filteredSummary})`
    );
  } else {
    lines.push(
      `**Occurrences:** ${data.totalOccurrences} ${pluralize(data.totalOccurrences, "occurrence")} across ${data.totalVerses} ${pluralize(data.totalVerses, "verse")}`
    );
  }

  if (sortedBooks.length > 0) {
    const topBooks = sortedBooks
      .slice(0, OCCURRENCES_TOP_BOOKS_LIMIT)
      .map(
        (b) =>
          `${b.bookName} (${b.occurrenceCount}×, ${b.verseCount} ${pluralize(b.verseCount, "verse")})`
      );
    const remaining = sortedBooks.length - topBooks.length;
    const suffix = remaining > 0 ? ` (+${remaining} more)` : "";
    lines.push(`**Top books:** ${topBooks.join(", ")}${suffix}`);
  }

  if (data.highFrequency && !data.bookFilter) {
    const exampleBook = sortedBooks[0]?.bookName ?? "John";
    lines.push(
      "",
      `> **Note:** High-frequency word (${data.totalOccurrences} ${pluralize(data.totalOccurrences, "occurrence")} across ${data.totalVerses} ${pluralize(data.totalVerses, "verse")}). Pass \`book\` (e.g., \`book: "${exampleBook}"\`) to narrow results to a specific book.`
    );
  }

  lines.push("");

  const totalMatching = data.bookFilter ? data.filteredVerses : data.totalVerses;

  if (data.occurrences.length === 0) {
    if (totalMatching === 0) {
      lines.push(
        data.bookFilter
          ? `No occurrences found in ${data.bookFilter}.`
          : "No occurrences found."
      );
    } else {
      lines.push(
        `No occurrences on this page (offset ${data.offset} exceeds ${totalMatching} matching ${pluralize(totalMatching, "verse")}).`
      );
    }
    lines.push("", `Showing 0 of ${totalMatching} ${pluralize(totalMatching, "verse")}`);
  } else {
    for (const [i, occ] of data.occurrences.entries()) {
      const rank = data.offset + i + 1;
      const versification = occ.unmapped
        ? ` (${data.source.toUpperCase()} ${occ.sourceChapter}:${occ.sourceVerse}, Hebrew superscription)`
        : occ.sourceChapter !== occ.chapter || occ.sourceVerse !== occ.verse
          ? ` (${data.source.toUpperCase()} ${occ.sourceChapter}:${occ.sourceVerse})`
          : "";
      const annotations: string[] = [];
      if (occ.gloss) annotations.push(`gloss: "${occ.gloss}"`);
      if (occ.matchCount > 1) annotations.push(`${occ.matchCount}×`);
      const annotationText =
        annotations.length > 0 ? ` _(${annotations.join("; ")})_` : "";
      const verseText =
        occ.text || (occ.unmapped ? "Hebrew superscription (no matching English verse)" : "Verse text unavailable");
      const refLabel = occ.unmapped
        ? `${occ.bookName} ${occ.sourceChapter}:${occ.sourceVerse}`
        : `${occ.bookName} ${occ.chapter}:${occ.verse}`;
      lines.push(
        `${rank}. **${refLabel}**${versification} — ${verseText}${annotationText}`
      );
    }

    const start = data.offset + 1;
    const end = data.offset + data.occurrences.length;
    let footer = `Showing ${start}–${end} of ${totalMatching} ${pluralize(totalMatching, "verse")}`;
    if (end < totalMatching) {
      if (end < OCCURRENCES_RESULT_WINDOW) {
        footer += ` (use \`offset: ${end}\` for more)`;
      } else {
        footer += ` (pagination window capped at ${OCCURRENCES_RESULT_WINDOW}; pass \`book\` to narrow results)`;
      }
    }
    lines.push("", footer);
  }

  if (data.attribution) {
    lines.push("", data.attribution);
  }

  return lines.join("\n");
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

function sanitizeWordMorph(morph?: string): string | undefined {
  if (!morph) return undefined;
  return morph.replace(/\s*\|\s*/g, " / ");
}

function formatAlignedWordPart(part: WordPart): string {
  const form = part.original ?? part.surface;
  const meta = [part.translit, part.lemma, part.strong, sanitizeWordMorph(part.morph)]
    .filter(Boolean)
    .join(", ");
  const gloss = part.gloss ? ` "${part.gloss}"` : "";
  return `${form}${meta ? ` (${meta})` : ""}${gloss}`;
}

function formatWordStudyLine(word: VerseWord): string {
  if (word.original) {
    if (word.parts && word.parts.length > 0) {
      const parts = word.parts.map(formatAlignedWordPart).join(" + ");
      return `${word.surface} → ${parts}`;
    }
    const meta = [word.translit, word.lemma, word.strong, sanitizeWordMorph(word.morph)]
      .filter(Boolean)
      .join(", ");
    const gloss = word.gloss ? ` "${word.gloss}"` : "";
    return meta
      ? `${word.surface} → ${word.original} (${meta})${gloss}`
      : `${word.surface} → ${word.original}${gloss}`;
  }

  const meta = [word.lemma, word.translit, word.strong, sanitizeWordMorph(word.morph)]
    .filter(Boolean)
    .join(", ");
  const gloss = word.gloss ? ` "${word.gloss}"` : "";
  const base = meta ? `${word.surface} [${meta}]${gloss}` : `${word.surface}${gloss}`;
  if (word.parts && word.parts.length > 0) {
    const hasAlignedParts = word.parts.some((p) => Boolean(p.original || p.translit));
    const parts = hasAlignedParts
      ? word.parts.map(formatAlignedWordPart).join(" + ")
      : word.parts
          .map((p) => {
            const pMeta = [p.strong, sanitizeWordMorph(p.morph)].filter(Boolean).join(",");
            const pGloss = p.gloss ? ` "${p.gloss}"` : "";
            return `${p.surface}${pMeta ? `(${pMeta})` : ""}${pGloss}`;
          })
          .join(" + ");
    return `${base} {${parts}}`;
  }
  return base;
}

function formatFootnoteRef(ref: { label?: string; target?: string }): string {
  const label = (ref.label ?? "").trim();
  const target = (ref.target ?? "").trim();
  if (!target || label.toUpperCase() === target.toUpperCase()) {
    return label || target;
  }
  return label ? `${label} [${target}]` : target;
}

function formatFootnotesSection(
  verses: Array<{ refLabel: string; footnotes?: VerseFootnote[] }>
): string[] {
  const items: string[] = [];
  for (const v of verses) {
    if (!v.footnotes || v.footnotes.length === 0) continue;
    const sorted = [...v.footnotes].sort((a, b) => a.index - b.index);
    for (const fn of sorted) {
      const kindTag = fn.kind === "apparatus" ? "apparatus" : "note";
      const refsList =
        fn.refs && fn.refs.length > 0
          ? fn.refs.map(formatFootnoteRef).filter(Boolean)
          : [];
      const refsSuffix = refsList.length > 0 ? ` (Refs: ${refsList.join("; ")})` : "";
      items.push(`• ${v.refLabel} [${kindTag}]: ${fn.text}${refsSuffix}`);
    }
  }
  if (items.length === 0) return [];
  return ["Footnotes:", ...items];
}

function formatLexiconSummaryLines(lexicon: Record<string, LexiconEntry>): string[] {
  const entries = Object.values(lexicon);
  if (entries.length === 0) return [];
  const lines = ["Lexicon entries:"];
  for (const entry of entries) {
    const gloss = entry.gloss ? ` — ${entry.gloss}` : "";
    const translit = entry.transliteration ? ` (${entry.transliteration})` : "";
    lines.push(`• ${entry.strong} ${entry.lemma}${translit}${gloss}`);
  }
  return lines;
}

function formatCrossReferences(
  data: CrossReferencesResponse,
  requestedOffset = 0
): string {
  const effectiveOffset = data.offset ?? requestedOffset;
  const headerRef =
    data.english_chapter !== undefined && data.english_verse !== undefined
      ? `${data.reference} (English ${data.english_chapter}:${data.english_verse})`
      : data.reference;
  const lines = [`### ${headerRef} · ${data.translation.toUpperCase()}`, ""];

  if (data.references.length === 0) {
    if (data.numbering_differs) {
      lines.push(
        "No cross-references recorded (this WLC verse is a Hebrew superscription with no separate English verse)."
      );
    } else if (effectiveOffset > 0) {
      lines.push(`No cross-references recorded at offset ${effectiveOffset}.`);
    } else {
      lines.push("No cross-references recorded.");
    }
  } else {
    for (const [i, item] of data.references.entries()) {
      const rank = effectiveOffset + i + 1;
      const wlcNote =
        item.wlc_chapter !== undefined && item.wlc_verse_start !== undefined
          ? ` (WLC ${item.wlc_chapter}:${item.wlc_verse_start}${
              item.wlc_chapter_end !== undefined && item.wlc_chapter_end !== item.wlc_chapter
                ? `-${item.wlc_chapter_end}:${item.wlc_verse_end ?? item.wlc_verse_start}`
                : item.wlc_verse_end !== undefined && item.wlc_verse_end > item.wlc_verse_start
                  ? `-${item.wlc_verse_end}`
                  : ""
            })`
          : "";
      const fallbackTag =
        item.text &&
        item.text_translation &&
        item.text_translation.toLowerCase() !== data.translation.toLowerCase()
          ? ` [${item.text_translation.toUpperCase()}]`
          : "";
      const preview = item.text ?? "Preview unavailable";
      const ellipsis = item.preview_truncated && item.text ? "…" : "";
      lines.push(
        `${rank}. **${item.reference}**${wlcNote}${fallbackTag} — ${preview}${ellipsis}`
      );
    }
    if (data.has_more) {
      const nextOffset = effectiveOffset + data.references.length;
      if (nextOffset <= CROSS_REF_MAX_OFFSET) {
        lines.push(
          "",
          `More related passages available (use \`offset: ${nextOffset}\` for more; maximum ${CROSS_REF_MAX_LIMIT} per request, offset up to ${CROSS_REF_MAX_OFFSET}).`
        );
      } else {
        lines.push(
          "",
          `More related passages exist beyond the pagination cap (maximum offset is ${CROSS_REF_MAX_OFFSET}).`
        );
      }
    }
  }

  lines.push(
    "",
    "[OpenBible.info](https://www.openbible.info/labs/cross-references/) · CC BY 4.0"
  );
  return lines.join("\n");
}

export interface CreateServerOptions {
  /** Optional fire-and-forget telemetry hook for each MCP tool invocation (no PII). */
  onToolCall?: (toolName: string, status: "ok" | "error", durationMs: number) => void;
}

// =============================================================================
// MCP Server Factory (new instance per request to avoid cross-client data leaks)
// =============================================================================
export function createServer(fetchApi: FetchApi, options?: CreateServerOptions) {
  const server = new McpServer({
    name: "Lucet Bible MCP",
    version: SERVER_VERSION,
  });

  const onToolCall = options?.onToolCall;
  if (onToolCall) {
    const originalRegisterTool = server.registerTool.bind(server);
    server.registerTool = ((...args: Parameters<typeof originalRegisterTool>) => {
      const [name, config, cb] = args;
      const wrappedCb = (async (...cbArgs: unknown[]) => {
        const startedAt = Date.now();
        let status: "ok" | "error" = "ok";
        try {
          const result = await (cb as (...a: unknown[]) => Promise<unknown>)(...cbArgs);
          if (result && typeof result === "object" && (result as { isError?: boolean }).isError) {
            status = "error";
          }
          return result;
        } catch (err) {
          status = "error";
          throw err;
        } finally {
          try {
            onToolCall(name, status, Math.max(0, Date.now() - startedAt));
          } catch {
            // Analytics must never fail a tool call
          }
        }
      }) as typeof cb;
      return originalRegisterTool(name, config, wrappedCb);
    }) as typeof server.registerTool;
  }

  // ===========================================================================
  // TOOL: Get Cross-References
  // ===========================================================================
  server.registerTool(
    "get_cross_references",
    {
      title: "Get Cross-References",
      description: `Find vote-ranked related passages with verse previews for one Bible verse.

- Supports pagination via \`limit\` (1–25, default 10) and \`offset\` (0–100, default 0).
- When \`translation\` is a single-testament or OT/AP edition (\`wlc\`, \`sblgnt\`, \`tcgnt\`, \`brenton\`, or \`lxx\`), cross-testament previews automatically fall back to \`bsb\` and display \`[BSB]\`.
- Input \`reference\` uses standard English versification by default (\`ref_versification: "english"\`); pass \`ref_versification: "wlc"\` when supplying a Hebrew Masoretic (WLC) reference such as \`Psalm 51:3\` or \`Joel 3:1\`.`,
      inputSchema: GET_CROSS_REFERENCES_SCHEMA,
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ reference, translation, limit, offset, ref_versification }) => {
      const data = await getCrossReferences(fetchApi, reference, {
        translation,
        limit,
        offset,
        refVersification: ref_versification,
      });
      if (isError(data)) return formatToolError(data, { reference });
      return { content: [{ type: "text", text: formatCrossReferences(data, offset ?? 0) }] };
    }
  );
  server.registerTool(
    "get_verse",
    {
      title: "Get Bible Verse",
      description: `Retrieve verse text by reference with optional word-study alignment/tagging (\`include_words: true\` on BSB, WLC, TCGNT, or SBLGNT) and optional translator/textual footnotes (\`include_footnotes: true\` on BSB, WEB, KJV, Brenton, TCGNT, or SBLGNT).

Examples: "John 3:16", "Romans 8:28-39", "Psalm 23", ("Genesis 1:1", translation="bsb", include_words=true, include_footnotes=true)

Supports comma-separated references with context inheritance:
- "Romans 14:14, 22-23" (inherits book and chapter)
- "Psalm 23, 24" (inherits book)
- "Genesis 1:1, 2:3" (inherits book, new chapter)
- "John 3:16, Romans 8:28" (independent references)`,
      inputSchema: GET_VERSE_SCHEMA,
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ reference, translation, include_words, include_footnotes }) => {
      const params = new URLSearchParams();
      if (translation) params.set("translation", translation);
      if (include_words) params.set("words", "1");
      if (include_footnotes) params.set("footnotes", "1");

      const query = params.toString();
      const path = `/verses/${encodeURIComponent(reference)}${query ? `?${query}` : ""}`;
      const data = await fetchApi<VerseResponse>(path);

      if (isError(data)) {
        return formatToolError(data, { reference });
      }

      const lines = [
        `📖 ${data.reference}`,
        `Translation: ${data.translation.name}`,
        "",
        data.text,
      ];

      if (include_words) {
        const versesWithWords = data.verses.filter((v) => v.words && v.words.length > 0);
        if (versesWithWords.length === 1 && data.verses.length === 1) {
          lines.push(
            "",
            `Words: ${versesWithWords[0].words!.map(formatWordStudyLine).join(" | ")}`
          );
        } else if (versesWithWords.length > 0) {
          lines.push("", "Words:");
          for (const v of versesWithWords) {
            lines.push(
              `• ${v.book_name} ${v.chapter}:${v.verse}: ${v.words!.map(formatWordStudyLine).join(" | ")}`
            );
          }
        }
      }

      if (include_footnotes) {
        const footnoteLines = formatFootnotesSection(
          data.verses.map((v) => ({
            refLabel: `${v.book_name} ${v.chapter}:${v.verse}`,
            footnotes: v.footnotes,
          }))
        );
        if (footnoteLines.length > 0) {
          lines.push("", ...footnoteLines);
        }
      }

      if (include_words && data.lexicon) {
        const lexiconLines = formatLexiconSummaryLines(data.lexicon);
        if (lexiconLines.length > 0) {
          lines.push("", ...lexiconLines);
        }
      }

      if (include_words && data.attribution && data.attribution.length > 0) {
        lines.push("", `Sources: ${data.attribution.map((a) => a.name).join("; ")}`);
      }

      return { content: [{ type: "text", text: lines.join("\n") }] };
    }
  );

  // ===========================================================================
  // TOOL: Get Chapter
  // ===========================================================================
  server.registerTool(
    "get_chapter",
    {
      title: "Get Bible Chapter",
      description: `Get full chapter text with verse numbers, prev/next navigation hints, optional word-study tagging/alignment (Strong's, original/lemma forms, morphology, glosses for BSB aligned English or WLC/TCGNT/SBLGNT original-language editions), and optional translator/textual footnotes.

Examples: ("Genesis", 1), ("PSA", 23), ("Genesis", 1, translation="bsb", include_words=true, include_footnotes=true), ("JHN", 3, translation="sblgnt", include_words=true)`,
      inputSchema: GET_CHAPTER_SCHEMA,
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ book, chapter, translation, include_words, include_footnotes }) => {
      const params = new URLSearchParams();
      if (translation) params.set("translation", translation);
      if (include_words) params.set("words", "1");
      if (include_footnotes) params.set("footnotes", "1");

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

      if (include_footnotes) {
        const footnoteLines = formatFootnotesSection(
          data.verses.map((v) => ({
            refLabel: `v.${v.verse}`,
            footnotes: v.footnotes,
          }))
        );
        if (footnoteLines.length > 0) {
          lines.push("", ...footnoteLines);
        }
      }

      if (include_words && data.lexicon) {
        const lexiconLines = formatLexiconSummaryLines(data.lexicon);
        if (lexiconLines.length > 0) {
          lines.push("", ...lexiconLines);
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

Examples: ("John 3:16", ["bsb", "msb", "web", "sblgnt"]), ("Isaiah 7:14", ["bsb", "brenton", "lxx", "wlc"])`,
      inputSchema: COMPARE_TRANSLATIONS_SCHEMA,
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ reference, translations }) => {
      const requested = Array.from(
        new Set(translations && translations.length > 0 ? translations : DEFAULT_COMPARE_TRANSLATIONS)
      );
      if (requested.length < COMPARE_MIN_TRANSLATIONS) {
        return formatToolError({
          error: `Provide at least ${COMPARE_MIN_TRANSLATIONS} distinct translations to compare.`,
        });
      }

      const encodedRef = encodeURIComponent(reference);
      const unknownErrors = new Map<string, string>();
      let remaining = [...requested];
      let legacyFallback = false;

      // Retry only when the batch endpoint reports a specific unknown translation ID (404),
      // shrinking `remaining` strictly on every step so the loop is bounded by requested.length.
      while (remaining.length >= COMPARE_MIN_TRANSLATIONS) {
        const batchPath = `/verses/${encodedRef}?translations=${remaining.map(encodeURIComponent).join(",")}`;
        const batchData = await fetchApi<CompareVersesApiResponse | VerseResponse>(batchPath);

        if (!isError(batchData)) {
          if (!isCompareVersesResponse(batchData)) {
            legacyFallback = true;
            break;
          }

          const availableEntries = batchData.translations.filter((t) => t.available);
          if (availableEntries.length === 0) {
            const firstErr = batchData.translations.find((t) => t.error)?.error;
            return formatToolError(
              { error: firstErr ?? `Could not find passage: ${reference}` },
              { reference }
            );
          }

          const byId = new Map(
            batchData.translations.map((entry) => [entry.id.toLowerCase(), entry])
          );
          const lines = [`📖 ${batchData.reference} — Translation Comparison`, ""];
          for (const tid of requested) {
            const unknownReason = unknownErrors.get(tid);
            if (unknownReason !== undefined) {
              lines.push(`• ${tid.toUpperCase()}: Unavailable (${unknownReason})`);
              lines.push("");
              continue;
            }
            const entry = byId.get(tid);
            if (!entry || !entry.available) {
              const reason = entry?.error || "Not available for this passage";
              lines.push(`• ${tid.toUpperCase()}: Unavailable (${reason})`);
              lines.push("");
            } else {
              lines.push(`• ${entry.id.toUpperCase()} (${entry.name})`);
              lines.push(entry.text ?? "");
              lines.push("");
            }
          }

          return { content: [{ type: "text", text: lines.join("\n").trim() }] };
        }

        const httpStatus = getApiErrorHttpStatus(batchData);
        const unknownMatch =
          httpStatus === 404 || httpStatus === undefined
            ? batchData.error.match(/Translation not found:\s*([^\s,]+)/i)
            : null;
        const missingId = unknownMatch?.[1]?.replace(/[.,;:!?]+$/, "").toLowerCase();

        if (missingId && remaining.includes(missingId)) {
          unknownErrors.set(missingId, batchData.error);
          remaining = remaining.filter((id) => id !== missingId);
          continue;
        }

        // Fail fast on HTTP 400 (bad reference / over-budget), 404 passage not found,
        // 429 rate limits, 5xx, timeouts, and aborts without fanning out upstream calls.
        return formatToolError(batchData, { reference });
      }

      if (!legacyFallback) {
        if (remaining.length === 1) {
          const validId = remaining[0];
          const params = new URLSearchParams({ translation: validId });
          const singleData = await fetchApi<VerseResponse>(
            `/verses/${encodedRef}?${params.toString()}`
          );
          if (isError(singleData)) {
            return formatToolError(singleData, { reference });
          }

          const lines = [`📖 ${singleData.reference} — Translation Comparison`, ""];
          for (const tid of requested) {
            if (tid === validId) {
              lines.push(`• ${singleData.translation.id.toUpperCase()} (${singleData.translation.name})`);
              lines.push(singleData.text ?? "");
              lines.push("");
            } else {
              const reason = unknownErrors.get(tid) ?? "Not available for this passage";
              lines.push(`• ${tid.toUpperCase()}: Unavailable (${reason})`);
              lines.push("");
            }
          }
          return { content: [{ type: "text", text: lines.join("\n").trim() }] };
        }

        const firstUnknown = unknownErrors.values().next().value;
        return formatToolError(
          { error: firstUnknown ?? `Could not find passage: ${reference}` },
          { reference }
        );
      }

      // Legacy fallback: only reached when an older upstream ignored ?translations=
      // and returned a 200 single-translation response without a `translations` array.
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
          lines.push(data.text ?? "");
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
      description: `Full-text search across English (WEB, KJV, BSB, MSB, Brenton), Hebrew (WLC), and Greek (LXX, TCGNT, SBLGNT) Scripture. Diacritics are folded automatically for Hebrew and Greek queries.

Examples: "love", "faith" in Romans, "peace" in OT,NT, "wisdom" in OT,AP (brenton), "אלהים" in wlc, "κοσμον" in sblgnt, "κυριος" in lxx`,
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
      if (id !== undefined) rawIds.push(id);
      if (ids !== undefined) rawIds.push(...ids);

      if (rawIds.length === 0) {
        return formatToolError({
          error: "Provide at least one Strong's lexicon ID via 'id' or 'ids' (e.g., 'G25' or 'H7225').",
        });
      }

      const invalidIds: string[] = [];
      const normalizedSet = new Set<string>();
      for (const raw of rawIds) {
        const norm = normalizeLexiconId(raw);
        if (!norm) {
          invalidIds.push(raw);
        } else {
          normalizedSet.add(norm);
        }
      }

      if (invalidIds.length > 0) {
        const formatted = invalidIds
          .slice(0, 5)
          .map((value) => `"${value}"`)
          .join(", ");
        const more = invalidIds.length > 5 ? ` (+${invalidIds.length - 5} more)` : "";
        return formatToolError({
          error: `Invalid Strong's lexicon ID${invalidIds.length === 1 ? "" : "s"}: ${formatted}${more}. Expected Greek (e.g., 'G25') or Hebrew (e.g., 'H7225', 'H1254A') Strong's numbers.`,
        });
      }

      const normalized = Array.from(normalizedSet);
      if (normalized.length > LOOKUP_LEXICON_MAX_IDS) {
        return formatToolError({
          error: `Too many lexicon IDs (${normalized.length}). Maximum is ${LOOKUP_LEXICON_MAX_IDS} per request.`,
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

      const entriesByNormalizedId = new Map<string, LexiconEntry>();
      for (const [entryKey, entry] of Object.entries(data.entries ?? {})) {
        const normKey =
          normalizeLexiconId(entryKey) ??
          normalizeLexiconId(entry.strong) ??
          entryKey.trim().toUpperCase();
        entriesByNormalizedId.set(normKey, entry);
      }

      const foundEntries: LexiconEntry[] = [];
      const missing: string[] = [];
      for (const reqId of normalized) {
        const entry = entriesByNormalizedId.get(reqId);
        if (entry) {
          foundEntries.push(entry);
        } else {
          missing.push(reqId);
        }
      }

      if (foundEntries.length === 0) {
        return formatToolError(
          { error: "not found" },
          { lexiconId: normalized.join(", ") }
        );
      }

      const lines = foundEntries.map(formatLexiconEntry);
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
  // TOOL: Find Word Occurrences
  // ===========================================================================
  server.registerTool(
    "find_word_occurrences",
    {
      title: "Find Word Occurrences",
      description: `Find every verse where a Greek (G*) or Hebrew (H*) Strong's word occurs across Scripture. Returns lexicon summary, total verse/occurrence counts, top book distribution, and paginated verse occurrences with contextual glosses.

Examples: id="G25", id="G25" book="John", id="H7225" translation="web" source="wlc"`,
      inputSchema: FIND_WORD_OCCURRENCES_SCHEMA,
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ id, translation, source, book, limit, offset }) => {
      const normalizedId = normalizeLexiconId(id);
      if (!normalizedId) {
        return formatToolError({
          error: `Invalid Strong's lexicon ID: "${id}". Expected a Greek (e.g., 'G25') or Hebrew (e.g., 'H7225', 'H1254A') Strong's number.`,
        });
      }

      const effectiveLimit = limit ?? OCCURRENCES_DEFAULT_LIMIT;
      const effectiveOffset = offset ?? 0;
      if (effectiveOffset + effectiveLimit > OCCURRENCES_RESULT_WINDOW) {
        return formatToolError({
          error: `offset + limit must not exceed ${OCCURRENCES_RESULT_WINDOW} (got offset=${effectiveOffset}, limit=${effectiveLimit}).`,
        });
      }

      const data = await getLexiconOccurrences(fetchApi, normalizedId, {
        translation: translation ?? OCCURRENCES_DEFAULT_TRANSLATION,
        source,
        book,
        limit: effectiveLimit,
        offset: effectiveOffset > 0 ? effectiveOffset : undefined,
      });

      if (isError(data)) {
        return formatToolError(data, { lexiconId: normalizedId });
      }

      return { content: [{ type: "text", text: formatLexiconOccurrences(data) }] };
    }
  );

  // ===========================================================================
  // TOOL: List Books
  // ===========================================================================
  server.registerTool(
    "list_books",
    {
      title: "List Bible Books",
      description:
        "List all books of the Bible with chapter counts. Filter by OT, NT, AP, OT,NT (66-book canon), OT,AP (Septuagint / Brenton / LXX canon), or all.",
      inputSchema: LIST_BOOKS_SCHEMA,
      annotations: READ_ONLY_IDEMPOTENT_ANNOTATIONS,
    },
    async ({ testament }) => {
      const isMultiTestament = testament === "OT,NT" || testament === "OT,AP";
      const params =
        testament && testament !== "ALL" && !isMultiTestament
          ? `?testament=${testament}`
          : "";
      const rawData = await fetchApi<Book[]>(`/books${params}`);

      if (isError(rawData)) {
        return formatToolError(
          rawData,
          testament && testament !== "ALL" ? { testament } : undefined
        );
      }

      const allowedTestaments = isMultiTestament
        ? new Set(testament.split(","))
        : null;
      const data = allowedTestaments
        ? rawData.filter((book) => allowedTestaments.has(book.testament))
        : rawData;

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

      return {
        content: [{ type: "text", text: lines.join("\n").trim() }],
        structuredContent: {
          books: data.map((book) => ({
            id: book.id,
            name: book.name,
            testament: book.testament,
            chapters: book.chapters,
            aliases: book.aliases ?? [],
          })),
        },
      };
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
        "List all available Bible translations with language, testaments, versification, and capabilities such as footnotes and word-study alignment (WEB, KJV, BSB, MSB, Brenton Septuagint, WLC Hebrew OT, LXX Greek Septuagint, TCGNT Greek NT, SBLGNT Greek NT).",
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
        lines.push(`  ${t.description ?? ""}`);
        const metaParts = [`Language: ${t.language}`];
        if (t.testaments && t.testaments.length > 0) {
          metaParts.push(`Testaments: ${t.testaments.join(",")}`);
        }
        if (t.versification) {
          metaParts.push(`Versification: ${t.versification}`);
        }
        metaParts.push(`License: ${t.license ?? ""}`);
        lines.push(`  ${metaParts.join(" | ")}`);

        const features: string[] = [];
        if (t.has_words) features.push("word-study (original)");
        if (t.has_aligned_words) features.push("aligned-words (English-to-original)");
        if (t.has_footnotes) features.push("footnotes");
        if (t.has_segments) features.push("red-letter");
        if (features.length > 0) {
          lines.push(`  Features: ${features.join(", ")}`);
        }
        lines.push("");
      }

      const structuredTranslations = data.map((t) => {
        const direction = resolveTranslationDirection(t);
        const script = resolveTranslationScript(t);
        return {
          id: t.id.toLowerCase(),
          name: t.name,
          shortName: t.id.toUpperCase(),
          language: t.language,
          direction,
          script,
          ...(t.license !== undefined ? { license: t.license } : {}),
          ...(t.description !== undefined ? { description: t.description } : {}),
          ...(t.revision !== undefined ? { revision: t.revision } : {}),
          ...(t.verse_count !== undefined ? { verse_count: t.verse_count } : {}),
          ...(t.testaments !== undefined ? { testaments: t.testaments } : {}),
          ...(t.versification !== undefined ? { versification: t.versification } : {}),
          ...(t.has_words !== undefined ? { has_words: t.has_words } : {}),
          ...(t.has_aligned_words !== undefined ? { has_aligned_words: t.has_aligned_words } : {}),
          ...(t.has_layout !== undefined ? { has_layout: t.has_layout } : {}),
          ...(t.has_segments !== undefined ? { has_segments: t.has_segments } : {}),
          ...(t.has_footnotes !== undefined ? { has_footnotes: t.has_footnotes } : {}),
        };
      });

      return {
        content: [{ type: "text" as const, text: lines.join("\n").trim() }],
        structuredContent: { translations: structuredTranslations },
      };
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
