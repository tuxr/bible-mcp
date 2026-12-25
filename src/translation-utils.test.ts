import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isRtlLanguage } from "./scripture-contracts.ts";
import { loadReaderInlineUtils, plain } from "./test-helpers.ts";
import {
  readerStructuredContent,
  resolveTranslationDirection,
  resolveTranslationScript,
  type TranslationLike,
} from "./translation-utils.ts";

describe("resolveTranslationDirection and resolveTranslationScript", () => {
  const directions: Array<[string, Omit<TranslationLike, "id" | "name">, "rtl" | "ltr"]> = [
    ["Hebrew", { language: "he" }, "rtl"],
    ["Arabic", { language: "ar" }, "rtl"],
    ["Syriac", { language: "syr" }, "rtl"],
    ["Persian with a region", { language: "fa-IR" }, "rtl"],
    ["Azeri in Arabic script", { language: "az-Arab" }, "rtl"],
    ["Arabic in Latin script", { language: "ar-Latn" }, "ltr"],
    ["Greek", { language: "grc" }, "ltr"],
    ["English", { language: "en" }, "ltr"],
    ["a script without a language", { script: "Syrc" }, "rtl"],
    ["an explicit rtl over the language", { language: "en", direction: "rtl" }, "rtl"],
    ["an explicit ltr over the language", { language: "he", direction: "ltr" }, "ltr"],
  ];
  for (const [label, metadata, expected] of directions) {
    it(`returns ${expected} for ${label}`, () => {
      assert.equal(
        resolveTranslationDirection({ id: "custom", name: "Custom", ...metadata }),
        expected
      );
    });
  }

  it("uses the explicit script before the language's own", () => {
    assert.equal(
      resolveTranslationScript({ id: "custom", name: "Custom", language: "ar", script: "Latn" }),
      "Latn"
    );
    assert.equal(
      resolveTranslationScript({ id: "sblgnt", name: "SBLGNT", language: "grc" }),
      "Grek"
    );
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

describe("reader text direction in the published page", () => {
  const { isRtlContent, isRtlLanguageTag } = loadReaderInlineUtils();

  const cases: Array<[string, unknown, boolean, string?]> = [
    // Complete payloads, as read_bible sends them.
    [
      "the Hebrew edition",
      { direction: "rtl", script: "Hebr", language: "he", translation: { id: "wlc", language: "he" } },
      true,
    ],
    [
      "a Greek edition",
      { direction: "ltr", script: "Grek", language: "grc", translation: { id: "sblgnt", language: "grc" } },
      false,
    ],
    [
      "an English edition",
      { direction: "ltr", script: "Latn", language: "en", translation: { id: "bsb", language: "en" } },
      false,
    ],

    // An explicit direction wins, and the passage's own comes before the edition's.
    ["an explicit rtl over an English edition", { direction: "rtl", translation: { id: "web", language: "en" } }, true],
    ["an explicit ltr over the Hebrew edition", { direction: "ltr", translation: { id: "wlc", language: "he" } }, false],
    ["an explicit ltr over an rtl edition", { direction: "ltr", translation: { id: "x", direction: "rtl" } }, false],
    ["the edition's rtl over the language", { language: "en", translation: { id: "x", direction: "rtl" } }, true],
    ["the edition's ltr over the language", { language: "he", translation: { id: "x", direction: "ltr" } }, false],

    // Without a direction, the language decides.
    ["Hebrew text", { language: "he", translation: { id: "x" } }, true],
    ["a Hebrew edition", { translation: { id: "x", language: "he" } }, true],
    ["Hebrew text in an English edition", { language: "he", translation: { id: "x", language: "en" } }, true],
    ["English text in the Hebrew edition", { language: "en", translation: { id: "wlc", language: "he" } }, false],
    ["English text marked with a Hebrew script", { language: "en", script: "Hebr" }, false],
    ["Greek", { language: "grc", translation: { id: "sblgnt" } }, false],
    ["Arabic with a region", { language: "ar-SA" }, true],
    ["Syriac", { language: "syr" }, true],
    ["Hebrew with an underscore", { language: "he_IL" }, true],
    ["Azeri in Arabic script", { language: "az-Arab" }, true],
    ["Azeri in lowercase Arabic script", { language: "az-arab" }, true],
    ["Arabic in Latin script", { language: "ar-Latn" }, false],
    ["English with a private-use subtag", { language: "en-x-hebr" }, false],
    ["English with a script after the region", { language: "en-US-Hebr" }, false],

    // Then the script, then the ID of the Hebrew edition.
    ["a Hebrew script", { script: "Hebr", translation: { id: "x" } }, true],
    ["an edition in Hebrew script", { translation: { id: "x", script: "Hebr" } }, true],
    ["a Greek script", { script: "Grek", translation: { id: "wlc" } }, false],
    ["the Hebrew edition by ID", { translation: { id: "WLC" } }, true],
    ["the Hebrew edition already on screen", {}, true, "wlc"],
    ["an English edition already on screen", {}, false, "web"],
    ["no data", null, false, "wlc"],
  ];
  for (const [label, data, expected, currentTranslation] of cases) {
    it(`is ${expected ? "rtl" : "ltr"} for ${label}`, () => {
      assert.equal(isRtlContent(data, currentTranslation), expected);
    });
  }

  it("knows the same right-to-left languages and scripts as scripture-contracts", () => {
    const letters = [..."abcdefghijklmnopqrstuvwxyz"];
    const addLetter = (codes: string[]) =>
      codes.flatMap((code) => letters.map((letter) => code + letter));
    const two = addLetter(letters);
    const three = addLetter(two);
    const scripts = addLetter(three).map((script) => `und-${script}`);
    // Every possible 2-letter and 3-letter language and 4-letter script.
    const tags = [...two, ...three, ...scripts];
    assert.deepEqual(tags.filter(isRtlLanguageTag), tags.filter(isRtlLanguage));
  });
});

describe("reader lists in the published page", () => {
  const { extractStructuredBooks, extractStructuredTranslations } = loadReaderInlineUtils();

  it("extracts typed translations including direction and script capabilities", () => {
    const extracted = extractStructuredTranslations({
      translations: [
        { id: "WEB", name: "World English Bible", shortName: "WEB", language: "en", direction: "ltr", script: "Latn" },
        { id: "wlc", name: "Westminster Leningrad Codex", language: "he", direction: "rtl", script: "Hebr" },
        { id: "", name: "Invalid" },
        null,
      ],
    });
    assert.deepEqual(plain(extracted), [
      { id: "web", name: "World English Bible", shortName: "WEB", language: "en", direction: "ltr", script: "Latn" },
      { id: "wlc", name: "Westminster Leningrad Codex", shortName: "WLC", language: "he", direction: "rtl", script: "Hebr" },
    ]);
    assert.deepEqual(plain(extractStructuredTranslations(null)), []);
    assert.deepEqual(plain(extractStructuredTranslations({})), []);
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
    assert.deepEqual(plain(extracted), {
      OT: [{ id: "GEN", name: "Genesis", chapters: 50 }],
      NT: [{ id: "JHN", name: "John", chapters: 21 }],
      AP: [{ id: "TOB", name: "Tobit", chapters: 200 }],
    });
    assert.equal(extractStructuredBooks({ books: [] }), null);
    assert.equal(extractStructuredBooks(undefined), null);
  });
});
