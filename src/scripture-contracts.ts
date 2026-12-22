/**
 * Canonical Shared Scripture Contracts
 *
 * CANONICAL SOURCE OF TRUTH: `bible-api/src/lib/scripture-contracts.ts`
 * Designed to be zero-dependency and synced verbatim into `bible-web` and `bible-mcp`.
 * Do not add runtime imports or environment-specific dependencies to this file.
 */

export const SCRIPTURE_CONTRACTS_VERSION = "2026-12-22.1";

// ---------------------------------------------------------------------------
// Shared Pagination, Batching & Validation Constants
// ---------------------------------------------------------------------------

export const CONCORDANCE_DEFAULT_LIMIT = 25;
export const CONCORDANCE_MAX_LIMIT = 50;
export const CONCORDANCE_MAX_OFFSET = 975;
export const CONCORDANCE_MAX_WINDOW = 1000;
export const CONCORDANCE_HIGH_FREQUENCY_THRESHOLD = 500;

export const CROSS_REF_DEFAULT_LIMIT = 10;
export const CROSS_REF_MAX_LIMIT = 25;
export const CROSS_REF_MAX_OFFSET = 100;

export const COMPARE_MIN_TRANSLATIONS = 2;
export const COMPARE_MAX_TRANSLATIONS = 6;

export const MAX_LEXICON_IDS = 200;

// ---------------------------------------------------------------------------
// Single-Chapter Books (verified against bible-api/src/lib/books-data.ts)
// ---------------------------------------------------------------------------

export const SINGLE_CHAPTER_BOOK_IDS: ReadonlySet<string> = new Set([
  "OBA", // Obadiah (OT)
  "PHM", // Philemon (NT)
  "2JN", // 2 John (NT)
  "3JN", // 3 John (NT)
  "JUD", // Jude (NT)
  "LJE", // Letter of Jeremiah (AP)
  "S3Y", // Prayer of Azariah (AP)
  "SUS", // Susanna (AP)
  "BEL", // Bel and the Dragon (AP)
  "MAN", // Prayer of Manasseh (AP)
  "PS2", // Psalm 151 (AP)
]);

// ---------------------------------------------------------------------------
// Lexicon ID Normalization
// ---------------------------------------------------------------------------

/**
 * Strictly normalize a Strong's lexicon ID.
 * - Greek: `G[1-9]\d{0,4}` (leading zeros stripped, uppercased; rejects Greek letter suffixes)
 * - Hebrew: `H[1-9]\d{0,4}[A-F]?` (leading zeros stripped, uppercased; suffixes limited to A-F)
 * - Rejects `G0`, `H0`, >5 significant digits, invalid prefixes, and malformed values.
 */
export function normalizeLexiconId(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length < 2 || trimmed.length > 12) return null;
  const match = trimmed.match(/^(?:(G)0*([1-9]\d{0,4})|(H)0*([1-9]\d{0,4})([A-F])?)$/i);
  if (!match) return null;
  if (match[1]) {
    return `G${match[2]!}`;
  }
  return `H${match[4]!}${(match[5] ?? "").toUpperCase()}`;
}

// ---------------------------------------------------------------------------
// BCP-47 RTL & Script Detection
// ---------------------------------------------------------------------------

export type TextDirection = "ltr" | "rtl";

/** ISO 15924 script subtags written right-to-left. */
const RTL_SCRIPTS: ReadonlySet<string> = new Set([
  "Hebr", // Hebrew
  "Arab", // Arabic
  "Syrc", // Syriac
  "Thaa", // Thaana (Divehi)
  "Nkoo", // N'Ko
  "Adlm", // Adlam
  "Mand", // Mandaic
  "Samr", // Samaritan
  "Rohg", // Hanifi Rohingya
  "Mend", // Mende Kikakui
  "Yezi", // Yezidi
]);

/** Primary BCP-47 language subtags mapped to their default ISO 15924 script. */
const PRIMARY_LANGUAGE_SCRIPTS: Readonly<Record<string, string>> = {
  // Hebrew / Aramaic / Yiddish (Hebr)
  he: "Hebr",
  iw: "Hebr",
  hbo: "Hebr",
  heb: "Hebr",
  yi: "Hebr",
  ji: "Hebr",
  ydd: "Hebr",
  arc: "Hebr",
  tmr: "Hebr",
  jpa: "Hebr",
  sam: "Hebr",

  // Syriac (Syrc)
  syr: "Syrc",
  syc: "Syrc",
  aii: "Syrc",
  cld: "Syrc",

  // Arabic / Persian / Urdu / Pashto / Sindhi / Uyghur / Kashmiri / Sorani / Balochi (Arab)
  ar: "Arab",
  arb: "Arab",
  arz: "Arab",
  apc: "Arab",
  ary: "Arab",
  ars: "Arab",
  fa: "Arab",
  pes: "Arab",
  prs: "Arab",
  ur: "Arab",
  ps: "Arab",
  pbt: "Arab",
  pbu: "Arab",
  pst: "Arab",
  sd: "Arab",
  ug: "Arab",
  ks: "Arab",
  ckb: "Arab",
  bal: "Arab",

  // Divehi (Thaa) & N'Ko (Nkoo)
  dv: "Thaa",
  nqo: "Nkoo",

  // Greek (Grek)
  grc: "Grek",
  el: "Grek",
  ell: "Grek",
  gkm: "Grek",
  pnt: "Grek",

  // Other common biblical / world LTR scripts
  cop: "Copt",
  ru: "Cyrl",
  uk: "Cyrl",
  bg: "Cyrl",
  sr: "Cyrl",
  be: "Cyrl",
  mk: "Cyrl",
  kk: "Cyrl",
  ky: "Cyrl",
  mn: "Cyrl",
  tg: "Cyrl",
  cu: "Cyrl",
  am: "Ethi",
  gez: "Ethi",
  ti: "Ethi",
  hy: "Armn",
  ka: "Geor",
  hi: "Deva",
  mr: "Deva",
  ne: "Deva",
  sa: "Deva",
  zh: "Hani",
  ja: "Jpan",
  ko: "Kore",
};

function parseBcp47(language: string | null | undefined): { primary: string; script?: string } {
  if (!language) return { primary: "" };
  const cleaned = language.trim().replace(/_/g, "-");
  if (!cleaned) return { primary: "" };
  const subtags = cleaned.split("-").filter(Boolean);
  const primary = (subtags[0] ?? "").toLowerCase();

  // Scan subtags after primary (skipping 3-letter extlang subtags, stopping at extension singletons)
  // for an explicit 4-letter ISO 15924 script subtag (e.g. `Hebr`, `Arab`, `Latn`, `Hans`).
  for (let i = 1; i < subtags.length; i++) {
    const tag = subtags[i]!;
    if (tag.length === 1) break; // singleton extension (e.g. -x-, -u-, -t-)
    if (/^[A-Za-z]{4}$/.test(tag)) {
      const normalizedScript = tag[0]!.toUpperCase() + tag.slice(1).toLowerCase();
      return { primary, script: normalizedScript };
    }
    // 2-letter region or 3-digit UN M.49 region means script subtag was omitted
    if (/^[A-Za-z]{2}$/.test(tag) || /^\d{3}$/.test(tag)) {
      break;
    }
  }

  return { primary };
}

/**
 * Determine the ISO 15924 script code (e.g. `"Latn"`, `"Hebr"`, `"Grek"`, `"Arab"`, `"Syrc"`)
 * for a BCP-47 language tag. Explicit script subtags take precedence over primary language defaults.
 */
export function languageScript(language: string | null | undefined): string {
  const { primary, script } = parseBcp47(language);
  if (script) return script;
  return PRIMARY_LANGUAGE_SCRIPTS[primary] ?? "Latn";
}

/**
 * Return true when a BCP-47 language tag uses a right-to-left script (either via an explicit
 * RTL script subtag like `az-Arab` / `he-Hebr`, or by default for Hebrew, Arabic, Syriac,
 * Aramaic, Persian, Urdu, Yiddish, etc.; explicit LTR scripts like `ar-Latn` return false).
 */
export function isRtlLanguage(language: string | null | undefined): boolean {
  return RTL_SCRIPTS.has(languageScript(language));
}

/** Return `"rtl"` or `"ltr"` for a BCP-47 language tag. */
export function languageDirection(language: string | null | undefined): TextDirection {
  return isRtlLanguage(language) ? "rtl" : "ltr";
}

// ---------------------------------------------------------------------------
// Canonical Scripture API DTO Interfaces
// ---------------------------------------------------------------------------

export type Testament = "OT" | "NT" | "AP";
/** Reference coordinate versification supported by cross-reference mapping endpoints. */
export type RefVersification = "english" | "wlc";
/** Stored edition versification reported on `/v1/translations` and compare metadata. */
export type EditionVersification = "english" | "wlc" | "lxx";
export type ConcordanceSource = "wlc" | "sblgnt" | "tcgnt";
export type Speaker = "jesus" | "narrator";

export interface VerseSegment {
  text: string;
  speaker: Speaker;
}

export type LayoutBlock =
  | "p"
  | "m"
  | "pi"
  | "q1"
  | "q2"
  | "q3"
  | "qr"
  | "pc"
  | "li1"
  | "li2";

export type LayoutItem =
  | { type: "text"; text: string; block?: LayoutBlock }
  | { type: "heading"; text: string; level: 1 | 2 | 3 }
  | { type: "title"; text: string }
  | { type: "speaker"; text: string }
  | { type: "break" };

export interface WordPart {
  surface: string;
  /** Original-language pointed Hebrew/Aramaic or accented Greek surface form (aligned translations like BSB). */
  original?: string;
  /** Transliteration of the original-language form (aligned translations like BSB). */
  translit?: string;
  lemma?: string;
  strong?: string;
  morph?: string;
  gloss?: string;
}

/**
 * One tagged word (original-language editions: one entry per whitespace token) or aligned
 * word/phrase span (aligned translations like BSB), in reading order.
 */
export interface VerseWord extends WordPart {
  /**
   * 0-based inclusive UTF-16 code-unit start offset into `verse.text` (present on aligned
   * translations like BSB such that `verse.text.slice(start, end) === surface`).
   */
  start?: number;
  /**
   * 0-based exclusive UTF-16 code-unit end offset into `verse.text` (present on aligned
   * translations like BSB; strictly non-overlapping monotonic `prev.end <= next.start`).
   */
  end?: number;
  /** Present when one token or phrase holds several tagged original words (Hebrew prefixes, dashed Greek, BSB multi-word alignments). */
  parts?: WordPart[];
}

export type FootnoteKind = "note" | "apparatus";

export interface FootnoteRef {
  /** Human-readable reference label as printed in the footnote (e.g. `"Genesis 5:32"`). */
  label: string;
  /** Canonical USFM-style target reference (e.g. `"GEN 5:32"`, `"LUK 3:35-36"`). */
  target: string;
}

export interface VerseFootnote {
  /** 0-based order of this footnote within the verse. */
  index: number;
  /** Whether this entry is a translator/explanatory note (`"note"`) or a critical textual apparatus note (`"apparatus"`). */
  kind: FootnoteKind;
  /**
   * 0-based UTF-16 character offset into `verse.text` where the footnote marker stood.
   * Omitted for footnotes attached to a verse's Psalm superscription rather than `verse.text`.
   */
  offset?: number;
  /** Clean plain display text of the footnote (leading chapter:verse reference stripped). */
  text: string;
  /** Optional structured Scripture references parsed from `\ref` / `<ref>` markup inside the footnote. */
  refs?: FootnoteRef[];
}

export interface LexiconEntry {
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

export interface Attribution {
  id: string;
  name: string;
  license: string;
  url: string;
}

export interface VerseResponse {
  book: string;
  book_name: string;
  chapter: number;
  verse: number;
  text: string;
  segments?: VerseSegment[];
  words?: VerseWord[];
  /** Present with `layout=1` on a verse that opens a block or carries a heading or title. */
  layout?: LayoutItem[];
  /** Present with `footnotes=1` on a verse that carries translator or textual footnotes. */
  footnotes?: VerseFootnote[];
}

export interface ChapterVerseResponse {
  verse: number;
  text: string;
  segments?: VerseSegment[];
  words?: VerseWord[];
  /** Present with `layout=1` on a verse that opens a block or carries a heading or title. */
  layout?: LayoutItem[];
  /** Present with `footnotes=1` on a verse that carries translator or textual footnotes. */
  footnotes?: VerseFootnote[];
}

export interface VersesApiResponse {
  reference: string;
  translation: {
    id: string;
    name: string;
    language: string;
  };
  verses: VerseResponse[];
  text: string;
  /** Present when `context=1..3` is requested: requested verse range within the returned window. */
  target?: {
    start_verse: number;
    end_verse: number;
  };
  /** Present when `context=1..3` is requested: highest verse number in that chapter for this translation. */
  chapter_last_verse?: number;
  /** Present with `words=1` (unless `lexicon=0`) when the translation is tagged. */
  lexicon?: Record<string, LexiconEntry>;
  attribution?: Attribution[];
}

export interface CompareTranslationChapter {
  id: string;
  name: string;
  language: string;
  direction: TextDirection;
  script: string;
  versification: string;
  available: boolean;
  verses: VerseResponse[];
  error?: string;
}

export interface CompareChapterApiResponse {
  book: {
    id: string;
    name: string;
    testament: Testament;
    chapters: number;
  };
  chapter: number;
  translations: CompareTranslationChapter[];
  navigation: ChapterNavigation;
  lexicon?: Record<string, LexiconEntry>;
  attributions?: Attribution[];
}

export interface CompareTranslationVerses {
  id: string;
  name: string;
  language: string;
  direction: TextDirection;
  script: string;
  versification: string;
  available: boolean;
  verses: VerseResponse[];
  text: string;
  error?: string;
}

export interface CompareVersesApiResponse {
  reference: string;
  translations: CompareTranslationVerses[];
  lexicon?: Record<string, LexiconEntry>;
  attributions?: Attribution[];
}

export interface ChapterNavigationTarget {
  book: string;
  chapter: number;
  testament: Testament;
}

export interface ChapterNavigation {
  previous: ChapterNavigationTarget | null;
  next: ChapterNavigationTarget | null;
}

export interface ChapterApiResponse {
  book: {
    id: string;
    name: string;
    testament: Testament;
  };
  chapter: number;
  translation: {
    id: string;
    name: string;
    language: string;
  };
  verses: ChapterVerseResponse[];
  verse_count: number;
  navigation: ChapterNavigation;
  /** Present with `words=1` when the translation is tagged: entries for this chapter's words only. */
  lexicon?: Record<string, LexiconEntry>;
  attribution?: Attribution[];
}

export interface SearchResult {
  book: string;
  book_name: string;
  chapter: number;
  verse: number;
  text: string;
  reference: string;
}

export interface SearchApiResponse {
  query: string;
  translation: string;
  /** Matching verses, counted exactly up to 1,000 (see total_capped). */
  total: number;
  /** True when more than `total` verses match; only the first 1,000 can be paged through. */
  total_capped: boolean;
  results: SearchResult[];
  /**
   * With `suggest=1` and no matches: up to three respelled queries that do match in the same
   * translation and scope, closest first. Empty when no word looks misspelled or the check failed.
   */
  suggestions?: string[];
}

/** Lean search response when `include_total=0` skips the FTS count query. */
export type SearchLeanApiResponse = Omit<SearchApiResponse, "total" | "total_capped">;

export interface BookApiResponse {
  id: string;
  name: string;
  testament: Testament;
  chapters: number;
  aliases: string[];
}

export interface TranslationApiResponse {
  id: string;
  name: string;
  language: string;
  license: string | null;
  description: string | null;
  /** eBible revision date (YYYY-MM-DD) the served text matches; null when not recorded. */
  revision: string | null;
  verse_count: number;
  testaments: string[];
  versification: string;
  has_words: boolean;
  /** True when the edition carries aligned English-to-original phrase/word spans with `start`/`end` offsets (e.g. BSB). */
  has_aligned_words?: boolean;
  has_layout: boolean;
  has_segments: boolean;
  has_footnotes: boolean;
  direction: TextDirection;
  script: string;
  attribution?: Attribution[];
}

export type LexiconLanguage = "grc" | "he";

export interface LexiconIdsApiResponse {
  language: LexiconLanguage;
  ids: string[];
}

export interface LexiconApiResponse {
  entries: Record<string, LexiconEntry>;
  attribution: Attribution[];
}

export interface LexiconEntryApiResponse extends LexiconEntry {
  attribution: Attribution[];
}

export interface LexiconOccurrenceBook {
  bookId: string;
  bookName: string;
  verseCount: number;
  occurrenceCount: number;
}

export interface LexiconOccurrenceItem {
  bookId: string;
  bookName: string;
  chapter: number;
  verse: number;
  sourceChapter: number;
  sourceVerse: number;
  text: string;
  gloss: string;
  matchCount: number;
  /** True when a WLC verse (e.g. a Hebrew Psalm superscription) has no 1:1 English verse. */
  unmapped?: true;
}

export interface LexiconOccurrencesApiResponse {
  entry: LexiconEntry;
  source: ConcordanceSource;
  translation: string;
  totalVerses: number;
  totalOccurrences: number;
  highFrequency: boolean;
  bookFilter: string | null;
  filteredVerses: number;
  limit: number;
  offset: number;
  books: LexiconOccurrenceBook[];
  occurrences: LexiconOccurrenceItem[];
  attribution: string;
  attributions?: Attribution[];
}

/** Lean concordance page returned when `meta=0` skips repeated `entry`, `books`, and totals. */
export type LexiconOccurrencesLeanApiResponse = Pick<
  LexiconOccurrencesApiResponse,
  "source" | "translation" | "bookFilter" | "limit" | "offset" | "occurrences" | "attribution" | "attributions"
>;

export interface CrossReferenceItem {
  book: string;
  book_name: string;
  chapter: number;
  verse_start: number;
  verse_end: number;
  votes: number;
  reference: string;
  text: string | null;
  text_translation: string | null;
  preview_truncated: boolean;
  /** Present when `target_versification=wlc`, `text_translation === "wlc"`, and WLC numbering differs from English. */
  wlc_chapter?: number;
  /** Present when the mapped WLC range spans into a different chapter than `wlc_chapter`. */
  wlc_chapter_end?: number;
  wlc_verse_start?: number;
  wlc_verse_end?: number;
}

export interface CrossReferencesApiResponse {
  reference: string;
  book: string;
  book_name: string;
  chapter: number;
  verse: number;
  translation: string;
  limit: number;
  offset: number;
  has_more: boolean;
  /** Present when `ref_versification=wlc` mapped an unmapped Hebrew Psalm superscription. */
  numbering_differs?: true;
  /** Present when `ref_versification=wlc` shifted the input verse to a different English verse. */
  english_chapter?: number;
  english_verse?: number;
  attribution: string[];
  attributions?: Attribution[];
  references: CrossReferenceItem[];
}

export interface ChapterCrossReferencesApiResponse {
  book: {
    id: string;
    name: string;
  };
  chapter: number;
  versification: RefVersification;
  counts: Record<string, number>;
  total_verses_with_refs: number;
}

export interface ErrorResponse {
  error: string;
  hint?: string;
}
