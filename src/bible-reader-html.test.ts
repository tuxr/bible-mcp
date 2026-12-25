import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { BIBLE_READER_HTML } from "./bible-reader-html.ts";
import { EXT_APPS_APP_IIFE, EXT_APPS_BUNDLE_VERSION } from "./ext-apps-bundle.ts";
import {
  BIBLE_READER_INLINE_UTILS,
  extractStructuredBooks,
  extractStructuredTranslations,
  hasReaderVerses,
  parseTranslationsList,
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
  it("gives the edition grid an active state and reduced-motion treatment", () => {
    assert.match(BIBLE_READER_HTML, /btn\.setAttribute\("aria-pressed", String\(currentTranslation === t\.id\)\)/);
    assert.match(BIBLE_READER_HTML, /<dialog[^>]+aria-labelledby="menuHeading"/);
    assert.match(BIBLE_READER_HTML, /prefers-reduced-motion: reduce/);
  });

  it("labels the book search field and uses semantic browse controls", () => {
    assert.match(BIBLE_READER_HTML, /<label class="search-field" for="bookSearch">[\s\S]*?<span class="visually-hidden">Search books<\/span>/);
    assert.doesNotMatch(BIBLE_READER_HTML, /<input[^>]+id="bookSearch"[^>]+autofocus/);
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

describe("copy button", () => {
  async function copy(navigator: unknown) {
    const fn = BIBLE_READER_HTML.match(/    async function copyVerses\(btn\) \{[\s\S]+?\n    \}/)?.[0];
    assert.ok(fn);
    const attrs: Record<string, string> = {};
    const btn = { textContent: "", innerHTML: "", setAttribute: (key: string, value: string) => { attrs[key] = value; } };
    let reset = () => {};
    const run = vm.runInNewContext(`${fn}\ncopyVerses`, {
      navigator,
      currentTranslation: "web",
      currentData: { reference: "John 11:35", translation: { name: "WEB" }, verses: [{ verse: 35, text: "Jesus wept." }] },
      clearTimeout() {},
      setTimeout: (callback: () => void) => { reset = callback; },
    }) as (button: typeof btn) => Promise<void>;
    await run(btn);
    const shown = [btn.textContent, attrs["aria-label"]];
    reset();
    assert.equal(attrs["aria-label"], "Copy verses");
    assert.match(btn.innerHTML, /^<svg/);
    return shown;
  }

  it("shows a tick only after the text was copied", async () => {
    const written: string[] = [];
    const clipboard = { writeText: async (text: string) => { written.push(text); } };
    assert.deepEqual(await copy({ clipboard }), ["✓", "Copied"]);
    assert.deepEqual(written, ["John 11:35 (WEB)\n\n35. Jesus wept."]);
  });

  it("says so when the host blocks the clipboard", async () => {
    const clipboard = { writeText: async () => { throw new Error("NotAllowedError"); } };
    assert.deepEqual(await copy({ clipboard }), ["Copy failed", "Copy failed"]);
    assert.deepEqual(await copy({}), ["Copy failed", "Copy failed"]);
  });
});

describe("embedded chapter picker", () => {
  class Cell {
    children: Cell[] = [];
    textContent = "";
    dataset: Record<string, string> = {};
    attrs: Record<string, string> = {};
    click = () => {};
    appendChild(child: Cell) { this.children.push(child); }
    replaceChildren() { this.children = []; }
    setAttribute(key: string, value: string) { this.attrs[key] = value; }
    addEventListener(action: string, handler: () => void) { if (action === "click") this.click = handler; }
    focus() {}
  }

  function gridFor(chapters: number) {
    const grid = new Cell();
    const opened: string[] = [];
    const fn = BIBLE_READER_HTML.match(/    function showChapters\(row, grid\) \{[\s\S]+?\n    \}/)?.[0];
    assert.ok(fn);
    vm.runInNewContext(fn + "\nshowChapters(row, grid);", {
      document: { createElement: () => new Cell() },
      row: { dataset: { name: "Psalms", chapters: String(chapters) } },
      grid,
      closeMenu() {},
      loadReference: (ref: string) => opened.push(ref),
    });
    return { grid, opened };
  }

  it("limits long books to 30 cells and navigates to the chosen range and last chapter", () => {
    const { grid, opened } = gridFor(150);
    const ranges = grid.children[0]!.children;
    assert.equal(grid.children.length, 31);
    assert.deepEqual(ranges.map(b => b.textContent), ["1–30", "31–60", "61–90", "91–120", "121–150"]);
    ranges[4]!.click();
    assert.equal(ranges[0]!.attrs["aria-pressed"], "false");
    assert.equal(ranges[4]!.attrs["aria-pressed"], "true");
    assert.equal(grid.children[1]!.textContent, "121");
    grid.children.at(-1)!.click();
    assert.deepEqual(opened, ["Psalms 150"]);
  });

  it("leaves short books flat and clips the last range to the chapter count", () => {
    assert.equal(gridFor(30).grid.children.length, 30);
    const { grid } = gridFor(31);
    grid.children[0]!.children[1]!.click();
    assert.equal(grid.children.length, 2);
    assert.equal(grid.children[1]!.attrs["aria-label"], "Psalms 31");
  });
});

describe("embedded navigation", () => {
  const chapter = (id: string) => ({
    reference: "John 3", translation: { id }, verses: [{ verse: 1, text: "Text" }],
  });

  function reader() {
    const retry = {
      textContent: "",
      click: (): Promise<void> | undefined => undefined,
      addEventListener(type: string, handler: () => Promise<void>) {
        if (type === "click") this.click = handler;
      },
    };
    const status = {
      textContent: "",
      appendChild(button: typeof retry) { assert.equal(button, retry); },
    };
    const focused: string[] = [];
    const pending = new Map<string, (value: unknown) => void>();
    const source = BIBLE_READER_HTML.match(/    let requestId = 0;[\s\S]*?\n    function switchTranslation[\s\S]*?\n    \}/)?.[0];
    assert.ok(source);
    const context = {
      currentData: chapter("bsb"), currentTranslation: "bsb",
      document: { createElement: () => retry },
      contentEl: { querySelector: (name: string) => name === ".reader-message" ? status
        : { focus: () => focused.push(name) } },
      render() {},
      withRetry: (call: () => Promise<unknown>) => call(),
      hasReaderVerses,
      app: {
        callServerTool: (call: { arguments: { translation: string } }) =>
          new Promise(resolve => pending.set(call.arguments.translation, resolve)),
      },
    };
    const select = vm.runInNewContext(source + "\nswitchTranslation;", context) as
      (id: string) => Promise<void> | undefined;
    const reply = (id: string, structuredContent: unknown, isError = false) =>
      pending.get(id)!({ structuredContent, isError });
    const load = vm.runInNewContext("loadReference", context) as
      (reference: string, translation: string, turn: string) => Promise<void>;
    return { context, select, reply, status, retry, focused, load };
  }

  it("retains the chapter and active edition on missing, empty or malformed responses", async () => {
    const { context, select, reply, status } = reader();
    for (const data of [undefined, { error: "unavailable" }, { verses: [] }, { verses: [null] }]) {
      const change = select("wlc");
      reply("wlc", data);
      await change;
      assert.equal(context.currentTranslation, "bsb");
      assert.deepEqual(context.currentData, chapter("bsb"));
      assert.match(status.textContent, /John 3 is unavailable in WLC/);
    }
  });

  it("retains the text on a resolved transient tool error and retries the requested edition", async () => {
    const { context, select, reply, status, retry } = reader();
    const change = select("kjv");
    const message = "Rate limit exceeded. Please try again in 30 seconds.";
    reply("kjv", { error: message, retryable: true }, true);
    await change;
    assert.equal(status.textContent.trim(), message);
    assert.equal(context.currentTranslation, "bsb");
    assert.deepEqual(context.currentData, chapter("bsb"));
    assert.equal(retry.textContent, "Retry");
    const retried = retry.click();
    reply("kjv", chapter("kjv"));
    await retried;
    assert.equal(context.currentTranslation, "kjv");
  });

  it("preserves the keyboard turn control on navigation and returns to the reference for a new edition", async () => {
    const { select, load, reply, focused } = reader();
    const turn = load("John 4", "bsb", "next");
    reply("bsb", { ...chapter("bsb"), reference: "John 4" });
    await turn;
    assert.deepEqual(focused, ['[data-turn="next"]:enabled']);
    const change = select("kjv");
    reply("kjv", chapter("kjv"));
    await change;
    assert.equal(focused.at(-1), ".reference");
  });

  it("accepts only the latest choice, including returning to the visible edition", async () => {
    const { context, select, reply, status } = reader();
    const earlier = select("kjv");
    const latest = select("web");
    reply("web", chapter("web"));
    await latest;
    reply("kjv", chapter("kjv"));
    await earlier;
    assert.equal(context.currentTranslation, "web");
    const cancelled = select("bsb");
    select("web");
    reply("bsb", chapter("bsb"));
    await cancelled;
    assert.equal(context.currentTranslation, "web");
    assert.deepEqual(context.currentData, chapter("web"));
    assert.equal(status.textContent, "");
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

describe("self-contained bundled ext-apps and structuredContent loaders (M3)", () => {
  it("contains zero unpkg.com CDN references and bundles the installed @modelcontextprotocol/ext-apps version", () => {
    assert.doesNotMatch(BIBLE_READER_HTML, /unpkg\.com/i);
    assert.doesNotMatch(EXT_APPS_APP_IIFE, /<\/script/i);
    assert.doesNotMatch(EXT_APPS_APP_IIFE, /<!--/);

    const extAppsPkg = JSON.parse(
      readFileSync(
        new URL("../node_modules/@modelcontextprotocol/ext-apps/package.json", import.meta.url),
        "utf8"
      )
    ) as { version: string };
    assert.equal(EXT_APPS_BUNDLE_VERSION, extAppsPkg.version);
    assert.ok(BIBLE_READER_HTML.includes(EXT_APPS_APP_IIFE));
    assert.match(BIBLE_READER_HTML, /const \{ App \} = __McpExtApps;/);
  });

  it("executes the bundled ext-apps IIFE in strict mode and constructs App", () => {
    const ctx: Record<string, unknown> = {
      console,
      setTimeout,
      clearTimeout,
      URL,
      TextEncoder,
      TextDecoder,
      crypto: webcrypto,
      window: {},
      document: {},
      navigator: {},
    };
    ctx.globalThis = ctx;
    ctx.self = ctx;
    const app = vm.runInNewContext(
      `"use strict";\n${EXT_APPS_APP_IIFE}\nconst { App } = __McpExtApps;\nnew App({ name: "Bible Reader", version: "1.0.0" });`,
      ctx
    ) as { connect?: unknown; callServerTool?: unknown; getHostContext?: unknown };
    assert.equal(typeof app.connect, "function");
    assert.equal(typeof app.callServerTool, "function");
    assert.equal(typeof app.getHostContext, "function");
  });

  it("loadTranslations prefers result.structuredContent.translations and falls back to legacy text parsing", async () => {
    const fnSource = BIBLE_READER_HTML.match(/    async function loadTranslations\(\) \{[\s\S]*?\n    \}/)?.[0];
    assert.ok(fnSource, "expected loadTranslations in BIBLE_READER_HTML");

    async function runLoadTranslations(toolResult: unknown) {
      let toggleReplaced = false;
      const ctx: Record<string, unknown> = {
        translationsCache: null,
        translationsLoading: false,
        translationsError: null,
        withRetry: (fn: () => Promise<unknown>) => fn(),
        app: { callServerTool: async () => toolResult },
        extractStructuredTranslations,
        parseTranslationsList,
        buildTranslationToggle: () => ({}),
        contentEl: {
          querySelector: () => ({
            replaceWith: () => {
              toggleReplaced = true;
            },
          }),
        },
      };
      await vm.runInNewContext(`${fnSource}\nloadTranslations();`, ctx);
      return {
        translationsCache: ctx.translationsCache as Array<{ id: string; name: string; shortName: string }> | null,
        translationsError: ctx.translationsError as string | null,
        toggleReplaced,
      };
    }

    // 1. Typed structuredContent wins even when content text is empty / unformatted
    const structuredRes = await runLoadTranslations({
      content: [{ type: "text", text: "unformatted fallback" }],
      structuredContent: {
        translations: [
          { id: "bsb", name: "Berean Standard Bible", shortName: "BSB", language: "en", direction: "ltr", script: "Latn" },
          { id: "wlc", name: "Westminster Leningrad Codex", shortName: "WLC", language: "he", direction: "rtl", script: "Hebr" },
        ],
      },
    });
    assert.equal(structuredRes.translationsError, null);
    assert.equal(structuredRes.toggleReplaced, true);
    assert.deepEqual(
      structuredRes.translationsCache?.map((t) => t.id),
      ["bsb", "wlc"]
    );

    // 2. Falls back to legacy bullet text parser when host strips structuredContent
    const fallbackRes = await runLoadTranslations({
      content: [{ type: "text", text: "• WEB - World English Bible\n• KJV - King James Version" }],
    });
    assert.equal(fallbackRes.translationsError, null);
    assert.deepEqual(
      fallbackRes.translationsCache?.map((t) => t.id),
      ["web", "kjv"]
    );
  });

  it("loadBookList prefers result.structuredContent.books and falls back to legacy text parsing", async () => {
    const loadSource = BIBLE_READER_HTML.match(/    async function loadBookList\(\) \{[\s\S]*?\n    \}/)?.[0];
    const parseSource = BIBLE_READER_HTML.match(/    function parseBookList\(text\) \{[\s\S]*?\n    \}/)?.[0];
    assert.ok(loadSource && parseSource, "expected loadBookList and parseBookList in BIBLE_READER_HTML");

    async function runLoadBookList(toolResult: unknown) {
      let rendered = false;
      const ctx: Record<string, unknown> = {
        bookListCache: null,
        bookListEl: { innerHTML: "", replaceChildren() {} },
        menuBackdrop: { open: true },
        bookSearchEl: { value: "" },
        document: {
          createElement: () => ({
            className: "",
            textContent: "",
            addEventListener() {},
            appendChild() {},
          }),
        },
        withRetry: (fn: () => Promise<unknown>) => fn(),
        app: { callServerTool: async () => toolResult },
        extractStructuredBooks,
        renderBookList: () => {
          rendered = true;
        },
      };
      await vm.runInNewContext(`${parseSource}\n${loadSource}\nloadBookList();`, ctx);
      return {
        bookListCache: ctx.bookListCache as {
          OT: Array<{ id: string; name: string; chapters: number }>;
          NT: Array<{ id: string; name: string; chapters: number }>;
          AP: Array<{ id: string; name: string; chapters: number }>;
        } | null,
        rendered,
      };
    }

    // 1. Typed structuredContent wins even when content text has no emoji headers
    const structuredRes = await runLoadBookList({
      content: [{ type: "text", text: "plain text without headers" }],
      structuredContent: {
        books: [
          { id: "GEN", name: "Genesis", testament: "OT", chapters: 50 },
          { id: "JHN", name: "John", testament: "NT", chapters: 21 },
          { id: "PS2", name: "Psalm 151", testament: "AP", chapters: 1 },
        ],
      },
    });
    assert.equal(structuredRes.rendered, true);
    assert.deepEqual(structuredRes.bookListCache, {
      OT: [{ id: "GEN", name: "Genesis", chapters: 50 }],
      NT: [{ id: "JHN", name: "John", chapters: 21 }],
      AP: [{ id: "PS2", name: "Psalm 151", chapters: 1 }],
    });

    // 2. Falls back to legacy text parser when host strips structuredContent
    const fallbackRes = await runLoadBookList({
      content: [
        {
          type: "text",
          text: "📜 OLD TESTAMENT\nGEN  Genesis (50 ch)\n✝️ NEW TESTAMENT\nJHN  John (21 ch)",
        },
      ],
    });
    assert.equal(fallbackRes.rendered, true);
    assert.deepEqual(JSON.parse(JSON.stringify(fallbackRes.bookListCache)), {
      OT: [{ id: "GEN", name: "Genesis", chapters: 50 }],
      NT: [{ id: "JHN", name: "John", chapters: 21 }],
      AP: [],
    });
  });
});

