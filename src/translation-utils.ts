import {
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

/** Resolve text direction for a translation, honoring explicit `direction`/`script` capabilities and BCP-47 language tags. */
export function resolveTranslationDirection(translation: TranslationLike): TextDirection {
  if (translation.direction === "rtl" || translation.direction === "ltr") {
    return translation.direction;
  }
  const lang = translation.language;
  if (lang && lang.trim()) {
    return languageDirection(lang);
  }
  if (translation.script && translation.script.trim()) {
    return languageDirection(`und-${translation.script.trim()}`);
  }
  return translation.id.toLowerCase() === "wlc" ? "rtl" : "ltr";
}

/** Resolve ISO 15924 script code for a translation, honoring explicit `script` capability when present. */
export function resolveTranslationScript(translation: TranslationLike): string {
  if (translation.script && translation.script.trim()) {
    return translation.script.trim();
  }
  const lang = translation.language;
  if (lang && lang.trim()) {
    return languageScript(lang);
  }
  return translation.id.toLowerCase() === "wlc" ? "Hebr" : "Latn";
}

export function readerStructuredContent(
  base: Record<string, unknown>,
  translation: TranslationLike
) {
  const direction = resolveTranslationDirection(translation);
  const script = resolveTranslationScript(translation);
  return {
    ...base,
    translation,
    direction,
    script,
    language: translation.language ?? (direction === "rtl" ? "he" : "en"),
  };
}

/**
 * Browser helpers injected into BIBLE_READER_HTML, where nothing can be imported.
 * The RTL lists repeat those behind isRtlLanguage in scripture-contracts.ts.
 * translation-utils.test.ts fails when the two disagree.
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
`;
