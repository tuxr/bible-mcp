import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  COMPARE_MAX_TRANSLATIONS,
  COMPARE_MIN_TRANSLATIONS,
  CONCORDANCE_DEFAULT_LIMIT,
  CONCORDANCE_HIGH_FREQUENCY_THRESHOLD,
  CONCORDANCE_MAX_LIMIT,
  CONCORDANCE_MAX_OFFSET,
  CONCORDANCE_MAX_WINDOW,
  CROSS_REF_DEFAULT_LIMIT,
  CROSS_REF_MAX_LIMIT,
  CROSS_REF_MAX_OFFSET,
  MAX_LEXICON_IDS,
  SCRIPTURE_CONTRACTS_VERSION,
  SINGLE_CHAPTER_BOOK_IDS,
  isRtlLanguage,
  languageDirection,
  languageScript,
  normalizeLexiconId,
  type EditionVersification,
  type FootnoteKind,
  type FootnoteRef,
  type TranslationApiResponse,
  type VerseFootnote,
  type VerseWord,
} from "./scripture-contracts.ts";

describe("scripture-contracts canonical parity", () => {
  it("exports version and shared pagination/batching constants", () => {
    assert.equal(SCRIPTURE_CONTRACTS_VERSION, "2026-12-21.4");
    assert.equal(CONCORDANCE_DEFAULT_LIMIT, 25);
    assert.equal(CONCORDANCE_MAX_LIMIT, 50);
    assert.equal(CONCORDANCE_MAX_OFFSET, 975);
    assert.equal(CONCORDANCE_MAX_WINDOW, 1000);
    assert.equal(CONCORDANCE_HIGH_FREQUENCY_THRESHOLD, 500);
    assert.equal(CROSS_REF_DEFAULT_LIMIT, 10);
    assert.equal(CROSS_REF_MAX_LIMIT, 25);
    assert.equal(CROSS_REF_MAX_OFFSET, 100);
    assert.equal(COMPARE_MIN_TRANSLATIONS, 2);
    assert.equal(COMPARE_MAX_TRANSLATIONS, 6);
    assert.equal(MAX_LEXICON_IDS, 200);
  });

  it("includes all 11 single-chapter books including PS2 (Psalm 151)", () => {
    const expected = [
      "OBA",
      "PHM",
      "2JN",
      "3JN",
      "JUD",
      "LJE",
      "S3Y",
      "SUS",
      "BEL",
      "MAN",
      "PS2",
    ];
    assert.equal(SINGLE_CHAPTER_BOOK_IDS.size, expected.length);
    for (const id of expected) {
      assert.equal(SINGLE_CHAPTER_BOOK_IDS.has(id), true, `missing ${id}`);
    }
    assert.equal(SINGLE_CHAPTER_BOOK_IDS.has("GEN"), false);
    assert.equal(SINGLE_CHAPTER_BOOK_IDS.has("PSA"), false);
  });

  it("normalizes Greek and Hebrew Strong's lexicon IDs and rejects invalid values", () => {
    assert.equal(normalizeLexiconId("G25"), "G25");
    assert.equal(normalizeLexiconId(" g0025 "), "G25");
    assert.equal(normalizeLexiconId("G05624"), "G5624");
    assert.equal(normalizeLexiconId("h07225"), "H7225");
    assert.equal(normalizeLexiconId("H01254a"), "H1254A");
    assert.equal(normalizeLexiconId("h1254f"), "H1254F");

    for (const invalid of [
      "",
      "   ",
      "G0",
      "H0",
      "H0000",
      "G25A",
      "H1254G",
      "H1254Z",
      "G123456",
      "H123456",
      "X123",
      "not-an-id",
      "H000000000001",
    ]) {
      assert.equal(
        normalizeLexiconId(invalid),
        null,
        `expected null for "${invalid}"`
      );
    }
  });

  it("detects BCP-47 RTL/LTR direction and ISO 15924 scripts accurately", () => {
    const rtlCases: Array<[string, string]> = [
      ["he", "Hebr"],
      ["heb", "Hebr"],
      ["hbo", "Hebr"],
      ["iw", "Hebr"],
      ["he-IL", "Hebr"],
      ["he_IL", "Hebr"],
      ["yi", "Hebr"],
      ["arc", "Hebr"],
      ["syr", "Syrc"],
      ["ar", "Arab"],
      ["ar-SA", "Arab"],
      ["fa", "Arab"],
      ["ur", "Arab"],
      ["az-Arab", "Arab"],
      ["und-Hebr", "Hebr"],
      ["dv", "Thaa"],
    ];

    for (const [lang, expectedScript] of rtlCases) {
      assert.equal(isRtlLanguage(lang), true, `expected RTL for ${lang}`);
      assert.equal(languageDirection(lang), "rtl", `expected rtl for ${lang}`);
      assert.equal(languageScript(lang), expectedScript, `script for ${lang}`);
    }

    const ltrCases: Array<[string | null | undefined, string]> = [
      ["en", "Latn"],
      ["en-US", "Latn"],
      ["ar-Latn", "Latn"],
      ["he-Latn", "Latn"],
      ["grc", "Grek"],
      ["el", "Grek"],
      ["ru", "Cyrl"],
      ["zh-Hans", "Hans"],
      ["", "Latn"],
      [null, "Latn"],
      [undefined, "Latn"],
    ];

    for (const [lang, expectedScript] of ltrCases) {
      assert.equal(isRtlLanguage(lang), false, `expected LTR for ${String(lang)}`);
      assert.equal(languageDirection(lang), "ltr", `expected ltr for ${String(lang)}`);
      assert.equal(languageScript(lang), expectedScript, `script for ${String(lang)}`);
    }
  });

  it("exposes Track 1 & 2 DTO shapes (footnotes, aligned words, LXX versification) and stays byte-identical to bible-api when sibling checkout exists", () => {
    const sampleVersification: EditionVersification = "lxx";
    const sampleKind: FootnoteKind = "apparatus";
    const sampleRef: FootnoteRef = { label: "John 1:1", target: "JHN 1:1" };
    const sampleFootnote: VerseFootnote = {
      index: 0,
      kind: sampleKind,
      offset: 16,
      text: "Variant note",
      refs: [sampleRef],
    };
    const sampleAlignedWord: VerseWord = {
      surface: "In the beginning",
      start: 0,
      end: 16,
      original: "בְּרֵאשִׁ֖ית",
      translit: "bə·rê·šîṯ",
      strong: "H7225",
      morph: "Prep-b | N-fs",
    };
    const sampleTranslation: Pick<
      TranslationApiResponse,
      "id" | "versification" | "has_aligned_words" | "has_footnotes"
    > = {
      id: "bsb",
      versification: sampleVersification,
      has_aligned_words: true,
      has_footnotes: true,
    };

    assert.equal(sampleFootnote.kind, "apparatus");
    assert.equal(sampleAlignedWord.start, 0);
    assert.equal(sampleTranslation.has_aligned_words, true);

    const apiContractUrl = new URL(
      "../../bible-api/src/lib/scripture-contracts.ts",
      import.meta.url
    );
    if (existsSync(apiContractUrl)) {
      const mcpBytes = readFileSync(new URL("./scripture-contracts.ts", import.meta.url));
      const apiBytes = readFileSync(apiContractUrl);
      assert.ok(
        mcpBytes.equals(apiBytes),
        "src/scripture-contracts.ts must be byte-identical to bible-api/src/lib/scripture-contracts.ts"
      );
    }
  });
});
