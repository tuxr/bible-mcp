import { EXT_APPS_APP_IIFE } from "./ext-apps-bundle.ts";
import { BIBLE_READER_INLINE_UTILS } from "./translation-utils.ts";

export const BIBLE_READER_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="dark light">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Hebrew:wght@400;700&display=swap" rel="stylesheet">
  <title>Lucet Bible Reader</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }

    :root {
      --bg-card: #141414;
      --bg-menu: #262625;
      --bg-menu-item: #363532;
      --text: #eeede9;
      --text-muted: #b7b6b0;
      --jesus: #ff7b72;
      --border: #44433f;
    }

    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: transparent;
      color: var(--text);
      padding: 0.5rem;
    }

    body.light {
      --bg-card: #faf9f6;
      --bg-menu: #eeece7;
      --bg-menu-item: #fffefa;
      --text: #252421;
      --text-muted: #66655f;
      --jesus: #cf222e;
      --border: #dfdcd4;
    }

    button, input {
      min-height: 2.75rem;
      font-family: inherit;
    }

    button { overflow-wrap: anywhere; }
    button:focus-visible, input:focus-visible { outline: 2px solid var(--text); outline-offset: 1px; }

    .menu-btn, .close-btn, .copy-btn { min-width: 2.75rem; flex: none; }

    .card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: clamp(1rem, 4vw, 1.5rem);
      overflow-wrap: anywhere;
      max-width: 700px;
      margin: 0 auto;
    }

    .header {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      align-items: center;
      margin-bottom: 1rem;
      gap: 0.75rem;
    }

    .menu-btn {
      padding: 0.5rem;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--text-muted);
      border-radius: 6px;
      cursor: pointer;
      transition: color 150ms, border-color 150ms, background-color 150ms;
      flex-shrink: 0;
    }

    .menu-btn:hover {
      color: var(--text);
      border-color: var(--text);
    }

    .reference {
      font: 500 1.5rem/1.15 Georgia, serif;
      letter-spacing: -0.025em;
      text-wrap: balance;
    }

    .translation-toggle {
      grid-column: 1 / -1;
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0.25rem;
      background: var(--bg-menu);
      border-radius: 12px;
      padding: 0.25rem;
    }

    @media (min-width: 34rem) {
      .translation-toggle { grid-template-columns: repeat(6, minmax(0, 1fr)); }
    }

    .translation-toggle.loading,
    .translation-toggle.error {
      display: block;
      padding: 0.375rem 0.75rem;
      font-size: 0.875rem;
      color: var(--text-muted);
    }

    .translation-toggle.error {
      color: var(--jesus);
    }

    .translation-btn {
      padding: 0.25rem;
      min-width: 0;
      border: none;
      background: transparent;
      color: var(--text-muted);
      border-radius: 8px;
      cursor: pointer;
      font-size: 0.8rem;
      font-weight: 500;
      transition: color 150ms, border-color 150ms, background-color 150ms;
    }

    .translation-btn.active {
      background: var(--text);
      color: var(--bg-card);
    }

    .translation-btn:hover:not(.active) {
      color: var(--text);
    }

    .verses {
      font: 1.125rem/1.7 Georgia, "Times New Roman", serif;
      margin: 1rem 0;
    }

    .verses.rtl {
      direction: rtl;
      text-align: right;
      font-family: "Noto Sans Hebrew", "David Libre", "Ezra SIL", "SBL Hebrew", "Times New Roman", serif;
      font-size: 1.15rem;
    }

    .verse {
      display: inline;
      unicode-bidi: isolate;
    }

    .verse-num {
      color: var(--text-muted);
      font: 500 0.75rem/1 system-ui, sans-serif;
      vertical-align: super;
      margin-right: 0.25rem;
      unicode-bidi: isolate;
    }

    .speaker-jesus {
      color: var(--jesus);
      font-weight: 600;
    }

    .verses.rtl .verse-num {
      margin-right: 0;
      margin-left: 0.25rem;
    }

    .nav-bar {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      margin-top: 1rem;
      padding-top: 1rem;
      border-top: 1px solid var(--border);
      gap: 0.5rem;
    }

    .nav-actions {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 0.5rem;
      min-width: 0;
      max-width: 100%;
    }

    @media (max-width: 34rem) {
      .nav-actions { flex-basis: 100%; order: 1; }
      .nav-bar > .nav-btn { flex: 1 1 0; }
    }

    .nav-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      min-width: 0;
      gap: 0.5rem;
      padding: 0.5rem 1rem;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--text);
      border-radius: 6px;
      cursor: pointer;
      font-size: 0.9rem;
      transition: color 150ms, border-color 150ms, background-color 150ms;
    }

    .nav-btn:hover:not(:disabled) {
      border-color: var(--text);
      color: var(--text);
    }

    .nav-btn:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }

    .nav-btn.center {
      flex: 1;
      justify-content: center;
      max-width: 200px;
    }

    .copy-btn {
      padding: 0.5rem;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--text-muted);
      border-radius: 6px;
      cursor: pointer;
      transition: color 150ms, border-color 150ms, background-color 150ms;
    }

    .copy-btn:hover {
      color: var(--text);
      border-color: var(--text);
    }

    .loading {
      text-align: center;
      color: var(--text-muted);
      padding: 2rem;
    }

    .error {
      color: var(--jesus);
      text-align: center;
      padding: 1rem;
    }

    .reader-message {
      margin-top: 0.75rem;
      font-size: 0.875rem;
      line-height: 1.5;
      color: var(--text-muted);
    }

    .reader-message:empty { display: none; }

    .error button {
      margin-top: 0.5rem;
      padding: 0.375rem 0.75rem;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--text);
      border-radius: 6px;
      cursor: pointer;
      font-size: 0.85rem;
    }

    .error button:hover {
      border-color: var(--text);
      color: var(--text);
    }

    /* Menu - slide-in side panel */
    .menu-backdrop {
      position: fixed;
      inset: 0;
      width: 100%;
      height: 100%;
      max-width: none;
      max-height: none;
      border: 0;
      color: inherit;
      background: transparent;
      overscroll-behavior: contain;
    }

    .menu-backdrop:not([open]) { pointer-events: none; }
    .menu-backdrop::backdrop { background: rgb(0 0 0 / 24%); }

    .menu-panel {
      position: fixed;
      top: 0.5rem;
      left: 0.5rem;
      bottom: 0.5rem;
      width: 22rem;
      max-width: calc(100% - 1rem);
      background: var(--bg-menu);
      border: 1px solid var(--border);
      border-radius: 12px;
      box-shadow: 4px 0 24px rgba(0, 0, 0, 0.4);
      z-index: 101;
      display: flex;
      flex-direction: column;
      overflow-wrap: anywhere;
    }

    @media (prefers-reduced-motion: no-preference) {
      .menu-backdrop {
        transition: display 180ms allow-discrete, overlay 180ms allow-discrete;
      }
      .menu-panel { transition: transform 180ms ease-out; }
      .menu-backdrop:not([open]) .menu-panel { transform: translateX(calc(-100% - 1rem)); }
      @starting-style {
        .menu-backdrop[open] .menu-panel { transform: translateX(calc(-100% - 1rem)); }
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .card *, .menu-panel * { transition: none !important; }
    }

    .menu-header {
      padding: 1rem 1.25rem;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      gap: 0.75rem;
    }

    .menu-header h2 {
      flex: 1;
      font-size: 1.1rem;
      font-weight: 600;
      color: var(--text);
    }

    .close-btn {
      padding: 0.375rem;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--text-muted);
      cursor: pointer;
      border-radius: 6px;
      transition: color 150ms, border-color 150ms, background-color 150ms;
    }

    .close-btn:hover {
      color: var(--text);
      border-color: var(--text);
    }

    .search-box {
      padding: 0.75rem 1.25rem;
      border-bottom: 1px solid var(--border);
    }

    .search-field {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding-inline: 1rem;
      border-radius: 0.625rem;
      background: var(--bg-menu-item);
      color: var(--text-muted);
      cursor: text;
    }

    .search-field svg { flex: none; }
    .search-input {
      min-width: 0;
      min-height: 2.75rem;
      width: 100%;
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--text);
      font: 400 1rem/1.5 system-ui, sans-serif;
    }

    .search-input::placeholder {
      color: var(--text-muted);
    }

    .search-field:focus-within { outline: 2px solid var(--text); outline-offset: 2px; }
    .search-field .search-input:focus { outline: none; }
    @media (forced-colors: active) {
      .search-field { border: 1px solid CanvasText; }
    }

    .visually-hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }

    .book-list {
      flex: 1;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: 0.5rem 0;
    }

    .testament-section {
      margin-bottom: 0.25rem;
    }

    .testament-header {
      width: 100%;
      padding: 0.75rem 1.25rem;
      border: 0;
      background: transparent;
      font-size: 0.75rem;
      font-weight: 600;
      text-align: left;
      text-transform: uppercase;
      color: var(--text-muted);
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 0.5rem;
      user-select: none;
    }

    .testament-header:hover {
      color: var(--text);
    }

    .testament-header .arrow {
      transition: transform 0.15s;
    }

    .testament-header.collapsed .arrow {
      transform: rotate(-90deg);
    }

    .testament-books {
      display: block;
    }

    .testament-books.collapsed {
      display: none;
    }

    .book-row {
      width: 100%;
      padding: 0.5rem 1.25rem;
      border: 0;
      background: transparent;
      color: var(--text);
      text-align: left;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 0.9rem;
    }

    .book-row:hover {
      background: var(--bg-menu-item);
    }

    .book-row.expanded {
      background: var(--bg-menu-item);
    }

    .book-name {
      flex: 1;
    }

    .book-chapters-count {
      color: var(--text-muted);
      font-size: 0.8rem;
    }

    .chapter-grid {
      display: none;
      padding: 0.5rem 1.25rem 0.75rem;
      background: var(--bg-menu-item);
      grid-template-columns: repeat(auto-fit, minmax(2.75rem, 1fr));
      gap: 0.375rem;
    }

    .chapter-grid.expanded { display: grid; }

    .chapter-ranges {
      grid-column: 1 / -1;
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem;
    }

    .chapter-ranges button {
      flex: 1 1 4.75rem;
      border: none;
      border-radius: 0.5rem;
      background: transparent;
      color: var(--text-muted);
      cursor: pointer;
    }

    .chapter-ranges [aria-pressed="true"] { color: var(--bg-card); background: var(--text); }

    .chapter-btn {
      border: 1px solid var(--border);
      background: var(--bg-menu);
      color: var(--text);
      border-radius: 4px;
      cursor: pointer;
      font-size: 0.8rem;
      transition: border-color 100ms;
    }

    .chapter-btn:hover {
      border-color: var(--text);
      color: var(--text);
    }

    .no-results {
      padding: 2rem 1rem;
      text-align: center;
      color: var(--text-muted);
    }
  </style>
</head>
<body>
  <div class="card">
    <div id="content" class="loading">Loading...</div>
  </div>

  <dialog class="menu-backdrop" id="menuBackdrop" aria-labelledby="menuHeading">
    <div class="menu-panel" id="menuPanel">
      <div class="menu-header">
        <h2 id="menuHeading">Books of the Bible</h2>
        <button class="close-btn" id="closeMenuBtn" aria-label="Close menu">
          <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.75.75 0 1 1 1.06 1.06L9.06 8l3.22 3.22a.75.75 0 1 1-1.06 1.06L8 9.06l-3.22 3.22a.75.75 0 0 1-1.06-1.06L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z"/></svg>
        </button>
      </div>
      <div class="search-box">
        <label class="search-field" for="bookSearch">
          <svg width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.65" stroke-linecap="round" aria-hidden="true">
            <path d="M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6"/>
          </svg>
          <span class="visually-hidden">Search books</span>
          <input type="search" class="search-input" id="bookSearch" placeholder="Search books">
        </label>
      </div>
      <div class="book-list" id="bookList">
        <div class="loading">Loading books...</div>
      </div>
    </div>
  </dialog>

  <script type="module">
    ${EXT_APPS_APP_IIFE}
    const { App } = __McpExtApps;

    const app = new App({ name: "Bible Reader", version: "1.0.0" });
    const contentEl = document.getElementById("content");
    const menuBackdrop = document.getElementById("menuBackdrop");
    const bookListEl = document.getElementById("bookList");
    const bookSearchEl = document.getElementById("bookSearch");
    const closeMenuBtn = document.getElementById("closeMenuBtn");

    let currentData = null;
    let currentTranslation = "web";
    let initialReference = null;
    let bookListCache = null;
    let expandedBook = null;
    let translationsCache = null;
    let translationsLoading = false;
    let translationsError = null;

    // HTML escape helper to prevent XSS in both element text and quoted attributes
    function escapeHtml(str) {
      return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function findByDataset(container, selector, key, value) {
      for (const node of container.querySelectorAll(selector)) {
        if (node.dataset[key] === value) return node;
      }
      return null;
    }

    ${BIBLE_READER_INLINE_UTILS}

    function translationButtonLabel(translation) {
      return (translation.shortName || translation.id || "").toUpperCase();
    }

    function buildTranslationToggle() {
      const toggleDiv = document.createElement("div");
      toggleDiv.className = "translation-toggle";
      toggleDiv.setAttribute("role", "group");
      toggleDiv.setAttribute("aria-label", "Translation");

      if (translationsLoading && !(translationsCache?.length > 0)) {
        toggleDiv.classList.add("loading");
        toggleDiv.textContent = "Loading translations...";
        return toggleDiv;
      }

      if (translationsError && !(translationsCache?.length > 0)) {
        toggleDiv.classList.add("error");
        toggleDiv.textContent = "Translations unavailable";
        toggleDiv.title = translationsError;
        const retryBtn = document.createElement("button");
        retryBtn.className = "translation-btn";
        retryBtn.textContent = "Retry";
        retryBtn.addEventListener("click", () => {
          translationsCache = null;
          translationsError = null;
          loadTranslations();
        });
        toggleDiv.appendChild(document.createTextNode(" "));
        toggleDiv.appendChild(retryBtn);
        return toggleDiv;
      }

      const translations = translationsCache?.length
        ? translationsCache
        : [{ id: currentTranslation, name: currentTranslation.toUpperCase() }];

      for (const t of translations) {
        const btn = document.createElement("button");
        btn.className = "translation-btn" + (currentTranslation === t.id ? " active" : "");
        btn.textContent = translationButtonLabel(t);
        btn.title = t.name || t.id;
        btn.setAttribute("aria-pressed", String(currentTranslation === t.id));
        btn.addEventListener("click", () => switchTranslation(t.id));
        toggleDiv.appendChild(btn);
      }

      return toggleDiv;
    }

    function render() {
      if (!currentData) {
        contentEl.textContent = "Loading...";
        contentEl.className = "loading";
        return;
      }

      if (currentData.error) {
        contentEl.textContent = currentData.error;
        contentEl.className = "error";
        return;
      }

      if (!hasReaderVerses(currentData)) {
        contentEl.textContent = "No verses were returned for this passage.";
        contentEl.className = "error";
        return;
      }

      contentEl.className = "";
      const { reference, verses, viewType, navigation, chapterContext } = currentData;

      // Build header with menu button
      const header = document.createElement("div");
      header.className = "header";

      const menuBtn = document.createElement("button");
      menuBtn.className = "menu-btn";
      menuBtn.title = "Browse books";
      menuBtn.setAttribute("aria-label", "Browse books");
      menuBtn.setAttribute("aria-haspopup", "dialog");
      menuBtn.innerHTML = '<svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M1 2.75A.75.75 0 0 1 1.75 2h12.5a.75.75 0 0 1 0 1.5H1.75A.75.75 0 0 1 1 2.75Zm0 5A.75.75 0 0 1 1.75 7h12.5a.75.75 0 0 1 0 1.5H1.75A.75.75 0 0 1 1 7.75ZM1.75 12h12.5a.75.75 0 0 1 0 1.5H1.75a.75.75 0 0 1 0-1.5Z"/></svg>';
      menuBtn.addEventListener("click", openMenu);
      header.appendChild(menuBtn);

      const refSpan = document.createElement("h1");
      refSpan.className = "reference";
      refSpan.tabIndex = -1;
      refSpan.textContent = reference;
      header.appendChild(refSpan);

      header.appendChild(buildTranslationToggle());

      const rtl = isRtlContent(currentData, currentTranslation);
      const versesDiv = document.createElement("div");
      versesDiv.className = "verses" + (rtl ? " rtl" : "");
      versesDiv.setAttribute("dir", rtl ? "rtl" : "ltr");
      verses.forEach(v => {
        const verseSpan = document.createElement("span");
        verseSpan.className = "verse";
        const num = document.createElement("span");
        num.className = "verse-num";
        num.textContent = v.verse;
        verseSpan.appendChild(num);
        if (Array.isArray(v.segments)) {
          v.segments.forEach(segment => {
            if (segment.speaker === "jesus") {
              const segmentSpan = document.createElement("span");
              segmentSpan.className = "speaker-jesus";
              segmentSpan.dataset.speaker = "jesus";
              segmentSpan.textContent = segment.text;
              verseSpan.appendChild(segmentSpan);
            } else {
              verseSpan.appendChild(document.createTextNode(segment.text));
            }
          });
          verseSpan.appendChild(document.createTextNode(" "));
        } else {
          verseSpan.appendChild(document.createTextNode(v.text + " "));
        }
        versesDiv.appendChild(verseSpan);
      });

      const navBar = document.createElement("div");
      navBar.className = "nav-bar";

      const hasNavigatedAway = initialReference && reference !== initialReference;

      if (viewType === "chapter" && navigation) {
        const prevBtn = document.createElement("button");
        prevBtn.className = "nav-btn";
        prevBtn.disabled = !navigation.previous;
        prevBtn.textContent = navigation.previous
          ? "← " + navigation.previous.book + " " + navigation.previous.chapter
          : "← Previous";
        prevBtn.dataset.turn = "previous";
        prevBtn.addEventListener("click", (event) => {
          if (navigation.previous) loadReference(navigation.previous.book + " " + navigation.previous.chapter,
            currentTranslation, event.detail === 0 ? "previous" : null);
        });

        const middleContainer = document.createElement("div");
        middleContainer.className = "nav-actions";

        if (hasNavigatedAway) {
          const resetBtn = document.createElement("button");
          resetBtn.className = "nav-btn";
          resetBtn.textContent = "↩ " + initialReference;
          resetBtn.title = "Return to original passage";
          resetBtn.addEventListener("click", () => loadReference(initialReference));
          middleContainer.appendChild(resetBtn);
        }

        const copyBtn = document.createElement("button");
        copyBtn.className = "copy-btn";
        copyBtn.title = "Copy verses";
        copyBtn.setAttribute("aria-label", "Copy verses");
        copyBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"/><path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"/></svg>';
        copyBtn.addEventListener("click", () => copyVerses(copyBtn));
        middleContainer.appendChild(copyBtn);

        const nextBtn = document.createElement("button");
        nextBtn.className = "nav-btn";
        nextBtn.disabled = !navigation.next;
        nextBtn.textContent = navigation.next
          ? navigation.next.book + " " + navigation.next.chapter + " →"
          : "Next →";
        nextBtn.dataset.turn = "next";
        nextBtn.addEventListener("click", (event) => {
          if (navigation.next) loadReference(navigation.next.book + " " + navigation.next.chapter,
            currentTranslation, event.detail === 0 ? "next" : null);
        });

        navBar.appendChild(prevBtn);
        navBar.appendChild(middleContainer);
        navBar.appendChild(nextBtn);
      } else {
        if (chapterContext) {
          const viewChapterBtn = document.createElement("button");
          viewChapterBtn.className = "nav-btn center";
          viewChapterBtn.textContent = "View " + chapterContext.bookName + " " + chapterContext.chapter;
          viewChapterBtn.addEventListener("click", () => {
            loadReference(chapterContext.bookName + " " + chapterContext.chapter);
          });
          navBar.appendChild(viewChapterBtn);
        }

        const copyBtn = document.createElement("button");
        copyBtn.className = "copy-btn";
        copyBtn.title = "Copy verses";
        copyBtn.setAttribute("aria-label", "Copy verses");
        copyBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"/><path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"/></svg>';
        copyBtn.addEventListener("click", () => copyVerses(copyBtn));
        navBar.appendChild(copyBtn);
      }

      const status = document.createElement("p");
      status.className = "reader-message";
      status.setAttribute("role", "status");
      contentEl.replaceChildren(header, status, versesDiv, navBar);
    }

    // Retry helper for cold start resilience
    async function withRetry(fn, retries = 1) {
      let lastError;
      for (let i = 0; i <= retries; i++) {
        try {
          return await fn();
        } catch (err) {
          lastError = err;
          if (i < retries) {
            await new Promise(r => setTimeout(r, 500)); // Brief delay before retry
          }
        }
      }
      throw lastError;
    }

    // Leave the current text and edition usable if the target is unavailable.
    let requestId = 0;
    async function loadReference(reference, translation = currentTranslation, turn = null) {
      const request = ++requestId;
      const status = contentEl.querySelector(".reader-message");
      if (status) status.textContent = "Opening " + reference + "…";
      const offerRetry = (message) => {
        if (request !== requestId || !status) return;
        status.textContent = message + " ";
        const retryBtn = document.createElement("button");
        retryBtn.className = "nav-btn";
        retryBtn.textContent = "Retry";
        retryBtn.addEventListener("click", () => loadReference(reference, translation, turn));
        status.appendChild(retryBtn);
      };
      try {
        const result = await withRetry(async () => {
          return await app.callServerTool({
            name: "read_bible",
            arguments: { reference, translation }
          });
        });
        if (request !== requestId) return;
        const next = result.structuredContent;
        // Tool errors resolve normally. A timeout, rate limit or outage says
        // nothing about the passage's availability in the chosen edition.
        if (next?.retryable || (result.isError && !next?.error)) {
          offerRetry(next?.error || "Could not open " + reference + ".");
          return;
        }
        if (!hasReaderVerses(next) || !next.verses.length || next.error || result.isError) {
          if (status) status.textContent = reference + " is unavailable in " + translation.toUpperCase() + ". Choose another passage or translation.";
          return;
        }
        currentData = next;
        currentTranslation = next.translation?.id || translation;
        render();
        const control = turn && contentEl.querySelector('[data-turn="' + turn + '"]:enabled');
        (control || contentEl.querySelector(".reference"))?.focus();
      } catch {
        offerRetry("Could not open " + reference + ".");
      }
    }

    function switchTranslation(translation) {
      if (translation === currentTranslation) {
        // Choosing the visible edition cancels an earlier pending change.
        requestId++;
        const status = contentEl.querySelector(".reader-message");
        if (status) status.textContent = "";
        return;
      }
      if (currentData?.reference) return loadReference(currentData.reference, translation);
    }

    async function copyVerses(btn) {
      if (!currentData) return;
      const translationName = currentData.translation?.name || currentTranslation.toUpperCase();
      const verseLines = currentData.verses.map(v => v.verse + ". " + v.text);
      const text = currentData.reference + " (" + translationName + ")\\n\\n" + verseLines.join("\\n");
      let copied = true;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // Hosts can sandbox this frame without clipboard access.
        copied = false;
      }
      btn.textContent = copied ? "✓" : "Copy failed";
      btn.setAttribute("aria-label", copied ? "Copied" : "Copy failed");
      clearTimeout(btn.resetTimer);
      btn.resetTimer = setTimeout(() => {
        btn.setAttribute("aria-label", "Copy verses");
        btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"/><path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"/></svg>';
      }, 1500);
    }

    async function loadTranslations() {
      if ((translationsCache?.length > 0) || translationsLoading) return;
      translationsLoading = true;
      translationsError = null;

      try {
        const result = await withRetry(async () => {
          return await app.callServerTool({
            name: "list_translations",
            arguments: {},
          });
        });
        const structured = extractStructuredTranslations(result.structuredContent);
        const parsed = structured.length
          ? structured
          : parseTranslationsList(result.content?.[0]?.text || "");
        if (!parsed.length) {
          translationsCache = null;
          translationsError = "No translations returned";
        } else {
          translationsCache = parsed;
        }
      } catch (err) {
        translationsCache = null;
        translationsError = err?.message || "Failed to load translations";
      } finally {
        translationsLoading = false;
        contentEl.querySelector(".translation-toggle")?.replaceWith(buildTranslationToggle());
      }
    }

    // Menu functions
    async function openMenu(event) {
      bookSearchEl.value = "";
      expandedBook = null;
      // A touch reader can browse without the keyboard covering the books.
      bookSearchEl.autofocus = event.detail === 0 || window.matchMedia("(pointer: fine)").matches;
      menuBackdrop.showModal();
      if (!bookListCache) {
        await loadBookList();
      } else {
        renderBookList();
      }
    }

    function closeMenu() {
      menuBackdrop.close();
    }

    async function loadBookList() {
      bookListEl.innerHTML = '<div class="loading">Loading books...</div>';
      try {
        const result = await withRetry(async () => {
          return await app.callServerTool({
            name: "list_books",
            arguments: {}
          });
        });
        // Prefer typed structuredContent; fall back to legacy text parser if stripped by host
        const structuredBooks = extractStructuredBooks(result.structuredContent);
        const books = structuredBooks || parseBookList(result.content?.[0]?.text || "");
        if (!Object.values(books).some(group => group.length)) throw Error("No books");
        bookListCache = books;
        if (menuBackdrop.open) renderBookList(bookSearchEl.value);
      } catch (err) {
        const errorDiv = document.createElement("div");
        errorDiv.className = "error";
        errorDiv.textContent = "Failed to load books. ";
        const retryBtn = document.createElement("button");
        retryBtn.className = "nav-btn";
        retryBtn.textContent = "Retry";
        retryBtn.addEventListener("click", () => loadBookList());
        errorDiv.appendChild(retryBtn);
        bookListEl.replaceChildren(errorDiv);
      }
    }

    function parseBookList(text) {
      const books = { OT: [], NT: [], AP: [] };
      let currentTestament = null;
      const lines = text.split("\\n");

      for (const line of lines) {
        if (line.includes("OLD TESTAMENT")) currentTestament = "OT";
        else if (line.includes("NEW TESTAMENT")) currentTestament = "NT";
        else if (line.includes("APOCRYPHA")) currentTestament = "AP";
        else if (currentTestament && line.match(/^[A-Z0-9]+\\s+.+\\(\\d+/)) {
          const match = line.match(/^([A-Z0-9]+)\\s+(.+?)\\s+\\((\\d+)/);
          if (match) {
            books[currentTestament].push({
              id: match[1],
              name: match[2].trim(),
              chapters: parseInt(match[3])
            });
          }
        }
      }
      return books;
    }

    // Only create cells for the open book and at most one screen of chapters.
    function showChapters(row, grid) {
      const count = Number(row.dataset.chapters);
      const name = row.dataset.name;
      const ranges = document.createElement("div");
      ranges.className = "chapter-ranges";

      function showRange(first) {
        grid.replaceChildren();
        if (count > 30) {
          for (const button of ranges.children) {
            button.setAttribute("aria-pressed", String(Number(button.dataset.first) === first));
          }
          grid.appendChild(ranges);
        }
        for (let i = first; i <= Math.min(count, first + 29); i++) {
          const chapter = document.createElement("button");
          chapter.className = "chapter-btn";
          chapter.textContent = String(i);
          chapter.setAttribute("aria-label", name + " " + i);
          chapter.addEventListener("click", () => {
            closeMenu();
            loadReference(name + " " + i);
          });
          grid.appendChild(chapter);
        }
      }

      if (count > 30) {
        ranges.setAttribute("role", "group");
        ranges.setAttribute("aria-label", "Chapter range");
        for (let first = 1; first <= count; first += 30) {
          const range = document.createElement("button");
          range.textContent = first + "–" + Math.min(count, first + 29);
          range.dataset.first = String(first);
          range.addEventListener("click", () => {
            showRange(first);
            range.focus({ preventScroll: true });
          });
          ranges.appendChild(range);
        }
      }
      showRange(1);
    }

    function renderBookList(filter = "") {
      if (!bookListCache) return;

      const filterLower = filter.toLowerCase();
      const testaments = [
        { key: "OT", label: "Old Testament", icon: "📜" },
        { key: "NT", label: "New Testament", icon: "✝️" },
        { key: "AP", label: "Apocrypha", icon: "📚" }
      ];

      let html = "";
      let hasResults = false;

      for (const t of testaments) {
        const books = bookListCache[t.key] || [];
        const filtered = filter
          ? books.filter(b => b.name.toLowerCase().includes(filterLower) || b.id.toLowerCase().includes(filterLower))
          : books;

        if (filtered.length === 0) continue;
        hasResults = true;

        html += '<div class="testament-section">';
        html += '<button type="button" class="testament-header" data-testament="' + t.key + '" aria-expanded="true" aria-controls="testament-books-' + t.key + '">';
        html += '<span class="arrow">▼</span> ' + t.icon + ' ' + t.label + ' (' + filtered.length + ')';
        html += '</button>';
        html += '<div class="testament-books" id="testament-books-' + t.key + '" data-testament-books="' + t.key + '">';

        for (const book of filtered) {
          const isExpanded = expandedBook === book.id;
          // Escape API data to prevent XSS if backend is compromised
          const safeId = escapeHtml(book.id);
          const safeName = escapeHtml(book.name);
          const chapterCount = Math.max(0, Math.min(200, Number.parseInt(String(book.chapters), 10) || 0));
          html += '<button type="button" class="book-row' + (isExpanded ? ' expanded' : '') + '" data-book="' + safeId + '" data-name="' + safeName + '" data-chapters="' + chapterCount + '" aria-label="Show chapters for ' + safeName + '" aria-expanded="' + isExpanded + '" aria-controls="book-chapters-' + safeId + '">';
          html += '<span class="book-name">' + safeName + '</span>';
          html += '<span class="book-chapters-count">' + chapterCount + ' ch</span>';
          html += '</button>';
          html += '<div class="chapter-grid' + (isExpanded ? ' expanded' : '') + '" id="book-chapters-' + safeId + '" data-book-chapters="' + safeId + '">';
          html += '</div>';
        }

        html += '</div></div>';
      }

      if (!hasResults) {
        // Use DOM API to safely display user input (prevents XSS)
        bookListEl.innerHTML = "";
        const noResults = document.createElement("div");
        noResults.className = "no-results";
        noResults.textContent = 'No books found for "' + filter + '"';
        bookListEl.appendChild(noResults);
        return;
      }

      bookListEl.innerHTML = html;

      // Add event listeners
      bookListEl.querySelectorAll(".testament-header").forEach(el => {
        el.addEventListener("click", () => {
          const testament = el.dataset.testament;
          const booksEl = findByDataset(bookListEl, ".testament-books", "testamentBooks", testament);
          el.classList.toggle("collapsed");
          booksEl?.classList.toggle("collapsed");
          el.setAttribute("aria-expanded", String(!el.classList.contains("collapsed")));
        });
      });

      bookListEl.querySelectorAll(".book-row").forEach(el => {
        const grid = el.nextElementSibling;
        if (grid.classList.contains("expanded")) showChapters(el, grid);
        el.addEventListener("click", () => {
          const bookId = el.dataset.book;
          const wasExpanded = expandedBook === bookId;

          // Collapse previous
          if (expandedBook) {
            const expandedBookEl = findByDataset(bookListEl, ".book-row", "book", expandedBook);
            expandedBookEl?.classList.remove("expanded");
            expandedBookEl?.setAttribute("aria-expanded", "false");
            const oldGrid = expandedBookEl?.nextElementSibling;
            oldGrid?.classList.remove("expanded");
            oldGrid?.replaceChildren();
          }

          // Expand new (if different)
          if (!wasExpanded) {
            el.classList.add("expanded");
            el.setAttribute("aria-expanded", "true");
            grid.classList.add("expanded");
            showChapters(el, grid);
            expandedBook = bookId;
          } else {
            el.setAttribute("aria-expanded", "false");
            expandedBook = null;
          }
        });
      });

    }

    // Event listeners
    closeMenuBtn.addEventListener("click", closeMenu);
    menuBackdrop.addEventListener("click", (e) => {
      if (e.target === menuBackdrop) closeMenu();
    });
    bookSearchEl.addEventListener("input", (e) => {
      renderBookList(e.target.value);
    });

    app.ontoolresult = (result) => {
      if (result.structuredContent) {
        requestId++;
        currentData = result.structuredContent;
        currentTranslation = result.structuredContent.translation?.id || currentTranslation || "web";
        if (!initialReference) {
          initialReference = result.structuredContent.reference;
        }
        render();
      }
    };

    app.onhostcontextchanged = (ctx) => {
      if (ctx.theme) {
        document.body.classList.toggle("light", ctx.theme === "light");
      }
    };

    await app.connect();
    loadTranslations();

    const ctx = app.getHostContext();
    if (ctx?.theme) {
      document.body.classList.toggle("light", ctx.theme === "light");
    }
  </script>
</body>
</html>`;
