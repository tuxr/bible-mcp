import { describe, it } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { BIBLE_READER_HTML } from "./bible-reader-html.ts";
import {
  BIBLE_READER_INLINE_UTILS,
  hasReaderVerses,
} from "./translation-utils.ts";

function loadInlineHasReaderVerses() {
  const context: Record<string, unknown> = {};
  vm.runInNewContext(BIBLE_READER_INLINE_UTILS, context);
  return context.hasReaderVerses as typeof hasReaderVerses;
}

describe("hasReaderVerses", () => {
  const validContent = { verses: [{ verse: 1, text: "In the beginning" }] };

  it("accepts renderable verse payloads", () => {
    assert.equal(hasReaderVerses(validContent), true);
    assert.equal(hasReaderVerses({ verses: [] }), true);
  });

  for (const malformedContent of [
    null,
    "not an object",
    {},
    { verses: null },
    { verses: "not an array" },
    { verses: [null] },
    { verses: [{ verse: "1", text: "wrong verse type" }] },
    { verses: [{ verse: 1, text: null }] },
  ]) {
    it(`rejects malformed reader payload: ${JSON.stringify(malformedContent)}`, () => {
      assert.equal(hasReaderVerses(malformedContent), false);
    });
  }

  it("keeps the inline UI payload guard in sync", () => {
    const inlineHasReaderVerses = loadInlineHasReaderVerses();
    const cases = [validContent, { verses: [] }, {}, { verses: null }, { verses: [null] }];

    for (const data of cases) {
      assert.equal(inlineHasReaderVerses(data), hasReaderVerses(data));
    }
  });
});

describe("Bible reader accessibility markup", () => {
  it("labels the book search field and uses semantic browse controls", () => {
    assert.match(BIBLE_READER_HTML, /<label class="visually-hidden" for="bookSearch">Search books<\/label>/);
    assert.match(BIBLE_READER_HTML, /<button type="button" class="testament-header"[\s\S]*?aria-expanded="true" aria-controls=/);
    assert.match(BIBLE_READER_HTML, /<button type="button" class="book-row[\s\S]*?aria-label="Show chapters for [\s\S]*?aria-expanded=/);
    assert.match(BIBLE_READER_HTML, /expandedBookEl\?\.setAttribute\("aria-expanded", "false"\)/);
  });

  it("renders a clear error instead of iterating malformed verses", () => {
    assert.match(BIBLE_READER_HTML, /if \(!hasReaderVerses\(currentData\)\)/);
    assert.match(BIBLE_READER_HTML, /No verses were returned for this passage\./);
  });

  it("renders API-provided Jesus segments with a non-color speaker cue", () => {
    assert.match(BIBLE_READER_HTML, /if \(Array\.isArray\(v\.segments\)\)/);
    assert.match(BIBLE_READER_HTML, /segment\.speaker === "jesus"/);
    assert.match(BIBLE_READER_HTML, /segmentSpan\.dataset\.speaker = "jesus"/);
    assert.match(BIBLE_READER_HTML, /segmentSpan\.textContent = segment\.text/);
    assert.match(BIBLE_READER_HTML, /--jesus: #ff7b72/);
    assert.match(BIBLE_READER_HTML, /--jesus: #cf222e/);
  });
});

describe("Bible reader XSS and selector hardening", () => {
  function extractEscapeHtml() {
    const match = BIBLE_READER_HTML.match(/function escapeHtml\(str\)\s*\{[\s\S]*?\n\s*\}/);
    assert.ok(match, "expected escapeHtml function in BIBLE_READER_HTML");
    const ctx: Record<string, unknown> = {};
    vm.runInNewContext(match[0], ctx);
    return ctx.escapeHtml as (str: unknown) => string;
  }

  it("escapes all HTML special characters including single and double quotes", () => {
    const escapeHtml = extractEscapeHtml();
    assert.equal(
      escapeHtml(`" onclick="alert(1)`),
      "&quot; onclick=&quot;alert(1)"
    );
    assert.equal(
      escapeHtml(`' onmouseover='evil()`),
      "&#39; onmouseover=&#39;evil()"
    );
    assert.equal(
      escapeHtml(`<script>&"test"</script>`),
      "&lt;script&gt;&amp;&quot;test&quot;&lt;/script&gt;"
    );
    assert.equal(escapeHtml(null), "");
    assert.equal(escapeHtml(undefined), "");
  });

  it("uses findByDataset instead of string-interpolated CSS attribute selectors", () => {
    assert.match(BIBLE_READER_HTML, /function findByDataset\(/);
    assert.doesNotMatch(BIBLE_READER_HTML, /querySelector\('\[data-book/);
    assert.doesNotMatch(BIBLE_READER_HTML, /querySelector\('\.book-row\[data-book/);
    assert.doesNotMatch(BIBLE_READER_HTML, /querySelector\('\[data-testament-books/);
  });

  it("sanitizes book chapter counts to bounded integers before interpolating into HTML", () => {
    assert.match(BIBLE_READER_HTML, /const chapterCount = Math\.max\(0, Math\.min\(200, Number\.parseInt\(String\(book\.chapters\), 10\) \|\| 0\)\)/);
  });
});

