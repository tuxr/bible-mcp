// =============================================================================
// Translation & RTL utilities (shared by MCP server and Bible Reader UI)
// =============================================================================

import {
  isRtlLanguage,
  languageDirection,
  languageScript,
  type TextDirection,
} from "./scripture-contracts.ts";

export interface TranslationLike {
  id: string;
  name: string;
  language?: string;
  direction?: TextDirection;
  script?: string;
}

export interface ParsedTranslation {
  id: string;
  name: string;
  shortName: string;
  language?: string;
  direction?: TextDirection;
  script?: string;
}

export interface ParsedBook {
  id: string;
  name: string;
  chapters: number;
}

export interface ParsedBookGroups {
  OT: ParsedBook[];
  NT: ParsedBook[];
  AP: ParsedBook[];
}

export interface ReaderContentLike {
  direction?: TextDirection;
  script?: string;
  language?: string;
  translation?: TranslationLike;
}

export interface ReaderVerse {
  verse: number;
  text: string;
}

export interface ReaderContentWithVerses extends ReaderContentLike {
  verses: ReaderVerse[];
}

/** Ensure a reader tool response contains a renderable verses array. */
export function hasReaderVerses(data: unknown): data is ReaderContentWithVerses {
  const verses =
    typeof data === "object" &&
    data !== null &&
    !Array.isArray(data) &&
    (data as { verses?: unknown }).verses;
  return (
    Array.isArray(verses) &&
    verses.every(
      (verse) =>
        typeof verse === "object" &&
        verse !== null &&
        typeof (verse as { verse?: unknown }).verse === "number" &&
        typeof (verse as { text?: unknown }).text === "string"
    )
  );
}

/** Resolve text direction for a translation, honoring explicit `direction`/`script` capabilities and BCP-47 language tags. */
export function resolveTranslationDirection(
  translation: TranslationLike,
  language?: string
): TextDirection {
  if (translation.direction === "rtl" || translation.direction === "ltr") {
    return translation.direction;
  }
  const lang = language ?? translation.language;
  if (lang && lang.trim()) {
    return languageDirection(lang);
  }
  if (translation.script && translation.script.trim()) {
    return languageDirection(`und-${translation.script.trim()}`);
  }
  return translation.id.toLowerCase() === "wlc" ? "rtl" : "ltr";
}

/** Resolve ISO 15924 script code for a translation, honoring explicit `script` capability when present. */
export function resolveTranslationScript(
  translation: TranslationLike,
  language?: string
): string {
  if (translation.script && translation.script.trim()) {
    return translation.script.trim();
  }
  const lang = language ?? translation.language;
  if (lang && lang.trim()) {
    return languageScript(lang);
  }
  return translation.id.toLowerCase() === "wlc" ? "Hebr" : "Latn";
}

/** Detect RTL from translation capability metadata, BCP-47 language code, or known RTL ID fallback. */
export function isRtlTranslation(
  translation: TranslationLike,
  language?: string
): boolean {
  return resolveTranslationDirection(translation, language) === "rtl";
}

/**
 * Reader-side RTL detection. Server-provided `direction`/`language`/`script` in
 * structuredContent is authoritative; BCP-47 and ID checks are defensive fallbacks
 * for older responses or missing metadata.
 */
export function isRtlContent(
  data: ReaderContentLike | null | undefined,
  fallbackTranslationId = "web"
): boolean {
  if (!data) return false;
  if (data.direction === "rtl") return true;
  if (data.direction === "ltr") return false;
  if (data.translation?.direction === "rtl") return true;
  if (data.translation?.direction === "ltr") return false;

  const lang = data.language ?? data.translation?.language;
  if (lang && lang.trim()) {
    return isRtlLanguage(lang);
  }

  const script = data.script ?? data.translation?.script;
  if (script && script.trim()) {
    return isRtlLanguage(`und-${script.trim()}`);
  }

  const id = (data.translation?.id ?? fallbackTranslationId).toLowerCase();
  return id === "wlc";
}

/** Extract typed translations from list_translations structuredContent. */
export function extractStructuredTranslations(
  structuredContent: unknown
): ParsedTranslation[] {
  if (
    !structuredContent ||
    typeof structuredContent !== "object" ||
    !Array.isArray((structuredContent as { translations?: unknown }).translations)
  ) {
    return [];
  }

  const translations: ParsedTranslation[] = [];
  for (const item of (structuredContent as { translations: unknown[] }).translations) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const rawId = typeof rec.id === "string" ? rec.id.trim() : "";
    const rawName = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!rawId || !rawName) continue;

    const shortName =
      typeof rec.shortName === "string" && rec.shortName.trim()
        ? rec.shortName.trim()
        : rawId.toUpperCase();
    const entry: ParsedTranslation = {
      id: rawId.toLowerCase(),
      name: rawName,
      shortName,
    };
    if (typeof rec.language === "string" && rec.language.trim()) {
      entry.language = rec.language.trim();
    }
    if (rec.direction === "rtl" || rec.direction === "ltr") {
      entry.direction = rec.direction;
    }
    if (typeof rec.script === "string" && rec.script.trim()) {
      entry.script = rec.script.trim();
    }
    translations.push(entry);
  }

  return translations;
}

/** Extract typed book groups from list_books structuredContent. */
export function extractStructuredBooks(
  structuredContent: unknown
): ParsedBookGroups | null {
  if (
    !structuredContent ||
    typeof structuredContent !== "object" ||
    !Array.isArray((structuredContent as { books?: unknown }).books)
  ) {
    return null;
  }

  const books: ParsedBookGroups = { OT: [], NT: [], AP: [] };
  let count = 0;
  for (const item of (structuredContent as { books: unknown[] }).books) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    const testament =
      typeof rec.testament === "string" ? rec.testament.trim().toUpperCase() : "";
    if (!id || !name || (testament !== "OT" && testament !== "NT" && testament !== "AP")) {
      continue;
    }
    const chapters = Math.max(
      0,
      Math.min(200, Number.parseInt(String(rec.chapters), 10) || 0)
    );
    books[testament].push({ id, name, chapters });
    count++;
  }

  return count > 0 ? books : null;
}

/** Legacy fallback: parse list_translations tool text output into translation entries. */
export function parseTranslationsList(text: string): ParsedTranslation[] {
  const translations: ParsedTranslation[] = [];
  const lines = text.split("\n");

  for (const line of lines) {
    const match = line.match(/^•\s+([A-Za-z0-9_.-]+)\s+-\s+(.+)$/);
    if (match) {
      translations.push({
        id: match[1].toLowerCase(),
        name: match[2].trim(),
        shortName: match[1],
      });
    }
  }

  return translations;
}

export function readerStructuredContent(
  base: Record<string, unknown>,
  translation: TranslationLike,
  language?: string
) {
  const resolvedLanguage = language ?? translation.language;
  const direction = resolveTranslationDirection(translation, resolvedLanguage);
  const script = resolveTranslationScript(translation, resolvedLanguage);
  return {
    ...base,
    translation,
    direction,
    script,
    language: resolvedLanguage ?? (direction === "rtl" ? "he" : "en"),
  };
}

/**
 * Inline browser helpers injected into BIBLE_READER_HTML.
 * Keep in sync with exported functions above — parity covered in translation-utils.test.ts.
 */
export const BIBLE_READER_INLINE_UTILS = `
    const RTL_SCRIPTS = new Set([
      "Hebr", "Arab", "Syrc", "Thaa", "Nkoo",
      "Adlm", "Mand", "Samr", "Rohg", "Mend", "Yezi",
    ]);
    const RTL_PRIMARY_LANGUAGES = new Set([
      "he", "iw", "hbo", "heb", "yi", "ji", "ydd", "arc", "tmr", "jpa", "sam",
      "syr", "syc", "aii", "cld",
      "ar", "arb", "arz", "apc", "ary", "ars",
      "fa", "pes", "prs", "ur", "ps", "pbt", "pbu", "pst",
      "sd", "ug", "ks", "ckb", "bal",
      "dv", "nqo",
    ]);

    function isRtlLanguageTag(language) {
      if (typeof language !== "string") return false;
      const cleaned = language.trim().replace(/_/g, "-");
      if (!cleaned) return false;
      const subtags = cleaned.split("-").filter(Boolean);
      const primary = (subtags[0] || "").toLowerCase();
      for (let i = 1; i < subtags.length; i++) {
        const tag = subtags[i];
        if (tag.length === 1) break;
        if (/^[A-Za-z]{4}$/.test(tag)) {
          const script = tag[0].toUpperCase() + tag.slice(1).toLowerCase();
          return RTL_SCRIPTS.has(script);
        }
        if (/^[A-Za-z]{2}$/.test(tag) || /^\\d{3}$/.test(tag)) break;
      }
      return RTL_PRIMARY_LANGUAGES.has(primary);
    }

    function hasReaderVerses(data) {
      return data && typeof data === "object" && !Array.isArray(data) && Array.isArray(data.verses)
        && data.verses.every(verse => verse && typeof verse === "object"
          && typeof verse.verse === "number" && typeof verse.text === "string");
    }

    function isRtlContent(data, currentTranslation) {
      if (!data) return false;
      if (data.direction === "rtl") return true;
      if (data.direction === "ltr") return false;
      if (data.translation?.direction === "rtl") return true;
      if (data.translation?.direction === "ltr") return false;
      const lang = data.language || data.translation?.language || "";
      if (typeof lang === "string" && lang.trim()) {
        return isRtlLanguageTag(lang);
      }
      const script = data.script || data.translation?.script || "";
      if (typeof script === "string" && script.trim()) {
        return isRtlLanguageTag("und-" + script.trim());
      }
      const id = (data.translation?.id || currentTranslation || "").toLowerCase();
      return id === "wlc";
    }

    function extractStructuredTranslations(structuredContent) {
      if (!structuredContent || typeof structuredContent !== "object" || !Array.isArray(structuredContent.translations)) {
        return [];
      }
      const translations = [];
      for (const item of structuredContent.translations) {
        if (!item || typeof item !== "object") continue;
        const rawId = typeof item.id === "string" ? item.id.trim() : "";
        const rawName = typeof item.name === "string" ? item.name.trim() : "";
        if (!rawId || !rawName) continue;
        const shortName = typeof item.shortName === "string" && item.shortName.trim()
          ? item.shortName.trim()
          : rawId.toUpperCase();
        const entry = {
          id: rawId.toLowerCase(),
          name: rawName,
          shortName,
        };
        if (typeof item.language === "string" && item.language.trim()) {
          entry.language = item.language.trim();
        }
        if (item.direction === "rtl" || item.direction === "ltr") {
          entry.direction = item.direction;
        }
        if (typeof item.script === "string" && item.script.trim()) {
          entry.script = item.script.trim();
        }
        translations.push(entry);
      }
      return translations;
    }

    function extractStructuredBooks(structuredContent) {
      if (!structuredContent || typeof structuredContent !== "object" || !Array.isArray(structuredContent.books)) {
        return null;
      }
      const books = { OT: [], NT: [], AP: [] };
      let count = 0;
      for (const item of structuredContent.books) {
        if (!item || typeof item !== "object") continue;
        const id = typeof item.id === "string" ? item.id.trim() : "";
        const name = typeof item.name === "string" ? item.name.trim() : "";
        const testament = typeof item.testament === "string" ? item.testament.trim().toUpperCase() : "";
        if (!id || !name || (testament !== "OT" && testament !== "NT" && testament !== "AP")) continue;
        const chapters = Math.max(0, Math.min(200, Number.parseInt(String(item.chapters), 10) || 0));
        books[testament].push({ id, name, chapters });
        count++;
      }
      return count > 0 ? books : null;
    }

    function parseTranslationsList(text) {
      const translations = [];
      const lines = text.split("\\n");
      for (const line of lines) {
        const match = line.match(/^•\\s+([A-Za-z0-9_.-]+)\\s+-\\s+(.+)$/);
        if (match) {
          translations.push({
            id: match[1].toLowerCase(),
            name: match[2].trim(),
            shortName: match[1],
          });
        }
      }
      return translations;
    }
`;
