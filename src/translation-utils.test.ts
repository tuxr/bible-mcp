import { describe, it } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {
  BIBLE_READER_INLINE_UTILS,
  extractStructuredBooks,
  extractStructuredTranslations,
  isRtlContent,
  isRtlTranslation,
  parseTranslationsList,
  readerStructuredContent,
  resolveTranslationDirection,
  resolveTranslationScript,
} from "./translation-utils.ts";

const LIST_TRANSLATIONS_SAMPLE = `📚 AVAILABLE TRANSLATIONS
────────────────────────────────────────

• WEB - World English Bible
  Modern English translation
  Language: en | License: Public Domain

• WLC - Westminster Leningrad Codex
  Hebrew Old Testament text
  Language: he | License: Public Domain

• asv.bsb - Berean Standard Bible
  Language: en | License: Public Domain
`;

function loadInlineUtils(currentTranslation = "web") {
  const ctx: Record<string, unknown> = { currentTranslation };
  vm.runInNewContext(BIBLE_READER_INLINE_UTILS, ctx);
  return ctx as {
    isRtlContent: typeof isRtlContent;
    extractStructuredTranslations: typeof extractStructuredTranslations;
    extractStructuredBooks: typeof extractStructuredBooks;
    parseTranslationsList: typeof parseTranslationsList;
  };
}

describe("isRtlTranslation", () => {
  it("detects WLC by translation id", () => {
    assert.equal(isRtlTranslation({ id: "wlc", name: "WLC" }), true);
  });

  it("detects Hebrew by language code he", () => {
    assert.equal(
      isRtlTranslation({ id: "custom-hebrew", name: "Custom", language: "he" }),
      true
    );
  });

  it("detects Hebrew by language code heb", () => {
    assert.equal(
      isRtlTranslation({ id: "custom", name: "Custom", language: "heb" }),
      true
    );
  });

  it("detects Hebrew by BCP-47 subtag he-*", () => {
    assert.equal(
      isRtlTranslation({ id: "custom", name: "Custom", language: "he-IL" }),
      true
    );
  });

  it("returns false for English translations", () => {
    assert.equal(
      isRtlTranslation({ id: "web", name: "WEB", language: "en" }),
      false
    );
    assert.equal(
      isRtlTranslation({ id: "kjv", name: "KJV", language: "en" }),
      false
    );
  });

  it("detects broader BCP-47 RTL languages and script subtags via scripture-contracts", () => {
    assert.equal(isRtlTranslation({ id: "arab", name: "Arabic", language: "ar" }), true);
    assert.equal(isRtlTranslation({ id: "pesh", name: "Peshitta", language: "syr" }), true);
    assert.equal(isRtlTranslation({ id: "farsi", name: "Persian", language: "fa-IR" }), true);
    assert.equal(isRtlTranslation({ id: "az", name: "Azeri", language: "az-Arab" }), true);
    assert.equal(isRtlTranslation({ id: "arabizi", name: "Arabizi", language: "ar-Latn" }), false);
    assert.equal(isRtlTranslation({ id: "sblgnt", name: "SBLGNT", language: "grc" }), false);
  });

  it("honors explicit direction and script capability fields from /v1/translations", () => {
    assert.equal(
      isRtlTranslation({ id: "custom", name: "Custom", language: "en", direction: "rtl" }),
      true
    );
    assert.equal(
      isRtlTranslation({ id: "wlc", name: "WLC", language: "he", direction: "ltr" }),
      false
    );
    assert.equal(
      resolveTranslationDirection({ id: "custom", name: "Custom", script: "Syrc" }),
      "rtl"
    );
    assert.equal(
      resolveTranslationScript({ id: "custom", name: "Custom", language: "ar", script: "Arab" }),
      "Arab"
    );
    assert.equal(
      resolveTranslationScript({ id: "sblgnt", name: "SBLGNT", language: "grc" }),
      "Grek"
    );
  });
});

describe("isRtlContent", () => {
  it("treats server direction rtl as authoritative", () => {
    assert.equal(
      isRtlContent({
        direction: "rtl",
        translation: { id: "web", name: "WEB", language: "en" },
      }),
      true
    );
  });

  it("treats server direction ltr as authoritative over wlc id", () => {
    assert.equal(
      isRtlContent({
        direction: "ltr",
        translation: { id: "wlc", name: "WLC", language: "he" },
      }),
      false
    );
  });

  it("falls back to language code when direction is absent", () => {
    assert.equal(
      isRtlContent({
        language: "he",
        translation: { id: "hebrew-text", name: "Hebrew" },
      }),
      true
    );
  });
});

describe("parseTranslationsList", () => {
  it("parses standard list_translations output", () => {
    const result = parseTranslationsList(LIST_TRANSLATIONS_SAMPLE);
    assert.deepEqual(result.map((t) => t.id), ["web", "wlc", "asv.bsb"]);
    assert.equal(result[2].name, "Berean Standard Bible");
    assert.equal(result[2].shortName, "asv.bsb");
  });

  it("returns empty array for unparseable text", () => {
    assert.deepEqual(parseTranslationsList("no translations here"), []);
  });
});

describe("readerStructuredContent", () => {
  it("uses the API translation language to mark arbitrary Hebrew translations RTL", () => {
    const result = readerStructuredContent(
      { viewType: "verses" },
      { id: "custom-hebrew", name: "Custom Hebrew", language: "he" }
    );
    assert.equal(result.direction, "rtl");
    assert.equal(result.language, "he");
  });

  it("includes rtl direction and Hebrew language for WLC", () => {
    const result = readerStructuredContent(
      { viewType: "verses" },
      { id: "wlc", name: "WLC", language: "he" }
    );
    assert.equal(result.direction, "rtl");
    assert.equal(result.language, "he");
  });

  it("falls back to the WLC ID when language metadata is absent", () => {
    const result = readerStructuredContent(
      { viewType: "verses" },
      { id: "wlc", name: "WLC" }
    );
    assert.equal(result.direction, "rtl");
    assert.equal(result.language, "he");
  });

  it("includes ltr direction for WEB", () => {
    const result = readerStructuredContent(
      { viewType: "verses" },
      { id: "web", name: "WEB", language: "en" }
    );
    assert.equal(result.direction, "ltr");
    assert.equal(result.script, "Latn");
    assert.equal(result.language, "en");
  });

  it("honors explicit direction and script capability metadata", () => {
    const result = readerStructuredContent(
      { viewType: "verses" },
      { id: "svd", name: "Smith & Van Dyck", language: "ar", direction: "rtl", script: "Arab" }
    );
    assert.equal(result.direction, "rtl");
    assert.equal(result.script, "Arab");
    assert.equal(result.language, "ar");
  });
});

describe("extractStructuredTranslations and extractStructuredBooks", () => {
  it("extracts typed translations including direction and script capabilities", () => {
    const extracted = extractStructuredTranslations({
      translations: [
        { id: "WEB", name: "World English Bible", shortName: "WEB", language: "en", direction: "ltr", script: "Latn" },
        { id: "wlc", name: "Westminster Leningrad Codex", language: "he", direction: "rtl", script: "Hebr" },
        { id: "", name: "Invalid" },
        null,
      ],
    });
    assert.deepEqual(extracted, [
      { id: "web", name: "World English Bible", shortName: "WEB", language: "en", direction: "ltr", script: "Latn" },
      { id: "wlc", name: "Westminster Leningrad Codex", shortName: "WLC", language: "he", direction: "rtl", script: "Hebr" },
    ]);
    assert.deepEqual(extractStructuredTranslations(null), []);
    assert.deepEqual(extractStructuredTranslations({}), []);
  });

  it("extracts typed books grouped by testament and bounds chapter counts", () => {
    const extracted = extractStructuredBooks({
      books: [
        { id: "GEN", name: "Genesis", testament: "OT", chapters: 50 },
        { id: "JHN", name: "John", testament: "nt", chapters: 21 },
        { id: "TOB", name: "Tobit", testament: "AP", chapters: 999 },
        { id: "BAD", name: "Unknown", testament: "XX", chapters: 5 },
      ],
    });
    assert.deepEqual(extracted, {
      OT: [{ id: "GEN", name: "Genesis", chapters: 50 }],
      NT: [{ id: "JHN", name: "John", chapters: 21 }],
      AP: [{ id: "TOB", name: "Tobit", chapters: 200 }],
    });
    assert.equal(extractStructuredBooks({ books: [] }), null);
    assert.equal(extractStructuredBooks(undefined), null);
  });
});

describe("BIBLE_READER_INLINE_UTILS parity", () => {
  it("inline isRtlContent matches module implementation", () => {
    const inline = loadInlineUtils("web");
    const cases: Array<Parameters<typeof isRtlContent>> = [
      [{ direction: "rtl", translation: { id: "web", name: "WEB" } }],
      [{ direction: "ltr", translation: { id: "wlc", name: "WLC" } }],
      [{ translation: { id: "custom", name: "Custom", direction: "rtl" } }],
      [{ language: "he", translation: { id: "hebrew", name: "Hebrew" } }],
      [{ language: "ar-SA", translation: { id: "svd", name: "Arabic" } }],
      [{ language: "syr", translation: { id: "pesh", name: "Peshitta" } }],
      [{ language: "az-Arab", translation: { id: "az", name: "Azeri" } }],
      [{ language: "ar-Latn", translation: { id: "arabizi", name: "Arabizi" } }],
      [{ script: "Hebr", translation: { id: "custom", name: "Custom" } }],
      [{ language: "grc", translation: { id: "sblgnt", name: "SBLGNT" } }],
      [{}, "wlc"],
      [null],
    ];

    for (const args of cases) {
      assert.equal(
        inline.isRtlContent(args[0], args[1]),
        isRtlContent(args[0], args[1]),
        `parity mismatch for ${JSON.stringify(args)}`
      );
    }
  });

  it("inline extractStructuredTranslations and extractStructuredBooks match module implementation", () => {
    const inline = loadInlineUtils();
    const translationsPayload = {
      translations: [
        { id: "BSB", name: "Berean Standard Bible", shortName: "BSB", language: "en", direction: "ltr", script: "Latn" },
        { id: "wlc", name: "Westminster Leningrad Codex", language: "he", direction: "rtl", script: "Hebr" },
      ],
    };
    assert.equal(
      JSON.stringify(inline.extractStructuredTranslations(translationsPayload)),
      JSON.stringify(extractStructuredTranslations(translationsPayload))
    );

    const booksPayload = {
      books: [
        { id: "GEN", name: "Genesis", testament: "OT", chapters: 50 },
        { id: "JHN", name: "John", testament: "NT", chapters: 21 },
        { id: "PS2", name: "Psalm 151", testament: "AP", chapters: 1 },
      ],
    };
    assert.equal(
      JSON.stringify(inline.extractStructuredBooks(booksPayload)),
      JSON.stringify(extractStructuredBooks(booksPayload))
    );
  });

  it("inline parseTranslationsList matches module implementation", () => {
    const inline = loadInlineUtils();
    assert.equal(
      JSON.stringify(inline.parseTranslationsList(LIST_TRANSLATIONS_SAMPLE)),
      JSON.stringify(parseTranslationsList(LIST_TRANSLATIONS_SAMPLE))
    );
  });
});
