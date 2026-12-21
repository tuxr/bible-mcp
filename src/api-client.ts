import {
  CROSS_REF_MAX_LIMIT,
  CROSS_REF_MAX_OFFSET,
  normalizeLexiconId as normalizeContractLexiconId,
  type ConcordanceSource,
  type LexiconEntry,
  type RefVersification,
} from "./scripture-contracts.ts";

export interface ApiError {
  error: string;
  rateLimited?: boolean;
  retryable?: boolean;
  aborted?: boolean;
  retryAfterSeconds?: number;
}

const errorHttpStatuses = new WeakMap<ApiError, number>();

/** Return the upstream HTTP status recorded for an ApiError returned by fetchApi, if any. */
export function getApiErrorHttpStatus(error: ApiError): number | undefined {
  return errorHttpStatuses.get(error);
}

export type LexiconSource = ConcordanceSource;
export type { LexiconEntry, RefVersification };

export const SINGLE_TESTAMENT_TRANSLATIONS = new Set<string>([
  "wlc",
  "sblgnt",
  "tcgnt",
]);
export const CROSS_REFERENCES_FALLBACK_TRANSLATIONS = new Set<string>([
  ...SINGLE_TESTAMENT_TRANSLATIONS,
  "brenton",
  "lxx",
]);
export const CROSS_REFERENCES_FALLBACK_TRANSLATION = "bsb";
export const CROSS_REFERENCES_MAX_LIMIT = CROSS_REF_MAX_LIMIT;
export const CROSS_REFERENCES_MAX_OFFSET = CROSS_REF_MAX_OFFSET;

export interface CrossReferenceItem {
  book?: string;
  book_name?: string;
  chapter?: number;
  verse_start?: number;
  verse_end?: number;
  votes?: number;
  reference: string;
  text: string | null;
  text_translation?: string | null;
  preview_truncated?: boolean;
  wlc_chapter?: number;
  wlc_chapter_end?: number;
  wlc_verse_start?: number;
  wlc_verse_end?: number;
}

export interface CrossReferencesResponse {
  reference: string;
  book?: string;
  book_name?: string;
  chapter?: number;
  verse?: number;
  translation: string;
  limit?: number;
  offset?: number;
  has_more: boolean;
  numbering_differs?: boolean;
  english_chapter?: number;
  english_verse?: number;
  attribution?: string[];
  references: CrossReferenceItem[];
}

export interface CrossReferencesOptions {
  translation?: string;
  limit?: number;
  offset?: number;
  refVersification?: RefVersification;
}

export interface LexiconBookCount {
  bookId: string;
  bookName: string;
  verseCount: number;
  occurrenceCount: number;
}

export interface LexiconOccurrence {
  bookId: string;
  bookName: string;
  chapter: number;
  verse: number;
  sourceChapter: number;
  sourceVerse: number;
  text: string;
  gloss: string;
  matchCount: number;
  unmapped?: boolean;
}

export interface LexiconOccurrencesResponse {
  entry: LexiconEntry;
  source: LexiconSource;
  translation: string;
  totalVerses: number;
  totalOccurrences: number;
  highFrequency: boolean;
  bookFilter: string | null;
  filteredVerses: number;
  limit: number;
  offset: number;
  books: LexiconBookCount[];
  occurrences: LexiconOccurrence[];
  attribution: string;
}

export interface LexiconOccurrencesOptions {
  translation?: string;
  source?: LexiconSource;
  book?: string;
  limit?: number;
  offset?: number;
}

export interface BibleApiEnv {
  BIBLE_API?: Fetcher;
  BIBLE_API_URL?: string;
}

export interface CacheLimits {
  metadata?: number;
  content?: number;
  search?: number;
  metadataTtlMs?: number;
  metadataMaxTtlMs?: number;
  contentTtlMs?: number;
  contentMaxTtlMs?: number;
  searchTtlMs?: number;
  searchMaxTtlMs?: number;
  metadataMaxBytes?: number;
  contentMaxBytes?: number;
  searchMaxBytes?: number;
}

export interface FetchApiOptions {
  /** Max automatic retries after HTTP 429 (default 2 → 3 total attempts). */
  maxRateLimitRetries?: number;
  /** Base delay for exponential backoff when Retry-After is absent (default 500ms). */
  retryBaseDelayMs?: number;
  /** Cap per-retry wait time and max Retry-After eligible for auto-retry (default 5000ms). */
  maxRetryDelayMs?: number;
  /** Injectable sleep for tests; defaults to setTimeout-based delay. */
  sleep?: (ms: number) => Promise<void>;
  /** Enable bounded in-isolate LRU caching for immutable/stable endpoints (default true). */
  enableCache?: boolean;
  /** Override cache sizes, TTLs, and byte caps (mainly for tests). */
  cacheLimits?: CacheLimits;
  /** Injectable clock for TTL/deadline tests; defaults to Date.now. */
  now?: () => number;
  /** End-user client IP (from cf-connecting-ip) to forward as X-Lucet-Client-IP. */
  clientIp?: string;
  /** Bounded timeout in ms per upstream attempt (default 15000ms). */
  timeoutMs?: number;
  /** Overall deadline in ms across all attempts and retry sleeps (default 20000ms). */
  totalTimeoutMs?: number;
  /** Optional caller AbortSignal for upstream Bible API requests. */
  signal?: AbortSignal;
}

export interface FetchApiRequestOptions {
  /** Per-request end-user client IP (from cf-connecting-ip) to forward as X-Lucet-Client-IP. */
  clientIp?: string;
  /** Per-request caller AbortSignal; combined with the bounded request timeout when provided. */
  signal?: AbortSignal;
}

export const DEFAULT_BIBLE_API_URL = "http://localhost:8787";
export const DEFAULT_MAX_RATE_LIMIT_RETRIES = 2;
export const DEFAULT_RETRY_BASE_DELAY_MS = 500;
export const DEFAULT_MAX_RETRY_DELAY_MS = 5000;
export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;
export const DEFAULT_TOTAL_TIMEOUT_MS = 20_000;
export const DEFAULT_METADATA_CACHE_MAX = 16;
export const DEFAULT_CONTENT_CACHE_MAX = 128;
export const DEFAULT_SEARCH_CACHE_MAX = 64;
export const DEFAULT_METADATA_CACHE_TTL_MS = 10 * 60 * 1000;
export const DEFAULT_METADATA_CACHE_MAX_TTL_MS = 15 * 60 * 1000;
export const DEFAULT_CONTENT_CACHE_TTL_MS = 30 * 60 * 1000;
export const DEFAULT_CONTENT_CACHE_MAX_TTL_MS = 60 * 60 * 1000;
export const DEFAULT_SEARCH_CACHE_TTL_MS = 300_000;
export const DEFAULT_SEARCH_CACHE_MAX_TTL_MS = 300_000;
// Byte caps are based on a serialized UTF-16 character estimate (length * 2),
// which corresponds to roughly 2-4x in parsed V8 heap (~16-32 MB for an 8 MiB
// content cap, safely below Cloudflare Workers' 128 MB isolate memory limit).
export const DEFAULT_METADATA_CACHE_MAX_BYTES = 512 * 1024;
export const DEFAULT_CONTENT_CACHE_MAX_BYTES = 8 * 1024 * 1024;
export const DEFAULT_SEARCH_CACHE_MAX_BYTES = 4 * 1024 * 1024;

export interface ParsedCacheControl {
  noStore: boolean;
  noCache: boolean;
  private: boolean;
  maxAgeMs?: number;
}

/** Parse relevant HTTP Cache-Control directives (no-store, no-cache, private, max-age). */
export function parseCacheControl(header: string | null): ParsedCacheControl {
  const result: ParsedCacheControl = {
    noStore: false,
    noCache: false,
    private: false,
  };
  if (!header) return result;

  for (const rawDirective of header.split(",")) {
    const directive = rawDirective.trim();
    if (!directive) continue;

    const eqIdx = directive.indexOf("=");
    const name = (eqIdx === -1 ? directive : directive.slice(0, eqIdx))
      .trim()
      .toLowerCase();
    const rawValue = eqIdx === -1 ? undefined : directive.slice(eqIdx + 1).trim();

    if (name === "no-store") {
      result.noStore = true;
    } else if (name === "no-cache") {
      result.noCache = true;
    } else if (name === "private") {
      result.private = true;
    } else if (name === "max-age" && rawValue !== undefined) {
      const unquoted =
        rawValue.startsWith('"') && rawValue.endsWith('"')
          ? rawValue.slice(1, -1)
          : rawValue;
      if (/^\d+$/.test(unquoted)) {
        const seconds = Number.parseInt(unquoted, 10);
        if (Number.isSafeInteger(seconds) && seconds >= 0) {
          result.maxAgeMs = seconds * 1000;
        }
      }
    }
  }

  return result;
}

interface CacheEntry {
  value: unknown;
  expiresAt: number;
  bytes: number;
}

type CacheBucket = "metadata" | "content" | "search";

function estimateValueBytes(value: unknown): number {
  try {
    const serialized = JSON.stringify(value);
    return serialized ? serialized.length * 2 : 0;
  } catch {
    return 0;
  }
}

class BoundedLruCache {
  private readonly store = new Map<string, CacheEntry>();
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly defaultTtlMs: number;
  private readonly maxTtlMs: number;
  private readonly now: () => number;
  private totalBytes = 0;

  constructor(options: {
    maxEntries: number;
    maxBytes: number;
    defaultTtlMs: number;
    maxTtlMs: number;
    now: () => number;
  }) {
    this.maxEntries = options.maxEntries;
    this.maxBytes = options.maxBytes;
    this.defaultTtlMs = options.defaultTtlMs;
    this.maxTtlMs = options.maxTtlMs;
    this.now = options.now;
  }

  private deleteEntry(key: string, entry: CacheEntry): void {
    this.store.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
  }

  private pruneExpired(currentTime: number): void {
    for (const [key, entry] of this.store) {
      if (currentTime >= entry.expiresAt) {
        this.deleteEntry(key, entry);
      }
    }
  }

  resolveTtlMs(cacheControl?: ParsedCacheControl): number | null {
    if (cacheControl?.noStore || cacheControl?.noCache || cacheControl?.private) {
      return null;
    }
    const rawTtl =
      cacheControl?.maxAgeMs !== undefined
        ? Math.min(cacheControl.maxAgeMs, this.maxTtlMs)
        : Math.min(this.defaultTtlMs, this.maxTtlMs);
    return rawTtl > 0 ? rawTtl : null;
  }

  get(key: string): unknown | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.deleteEntry(key, entry);
      return undefined;
    }
    // Refresh recency (Map preserves insertion order)
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(
    key: string,
    value: unknown,
    options?: { ttlMs?: number; approxValueBytes?: number }
  ): void {
    if (this.maxEntries <= 0 || this.maxBytes <= 0) return;
    const ttlMs = options?.ttlMs ?? Math.min(this.defaultTtlMs, this.maxTtlMs);
    if (ttlMs <= 0) return;

    const valueBytes =
      options?.approxValueBytes !== undefined
        ? Math.max(0, options.approxValueBytes)
        : estimateValueBytes(value);
    const entryBytes = key.length * 2 + valueBytes;

    const existing = this.store.get(key);
    if (existing) {
      this.deleteEntry(key, existing);
    }

    // Never store a single entry that exceeds the bucket's byte cap.
    if (entryBytes > this.maxBytes) {
      return;
    }

    const currentTime = this.now();
    if (this.store.size >= this.maxEntries || this.totalBytes + entryBytes > this.maxBytes) {
      this.pruneExpired(currentTime);
    }

    while (
      this.store.size > 0 &&
      (this.store.size >= this.maxEntries || this.totalBytes + entryBytes > this.maxBytes)
    ) {
      const oldest = this.store.entries().next().value;
      if (!oldest) break;
      this.deleteEntry(oldest[0], oldest[1]);
    }

    this.store.set(key, {
      value,
      expiresAt: currentTime + ttlMs,
      bytes: entryBytes,
    });
    this.totalBytes += entryBytes;
  }
}

function normalizePathSegment(segment: string): string {
  try {
    return encodeURIComponent(decodeURIComponent(segment));
  } catch {
    return segment;
  }
}

/**
 * Canonicalize an API path + query string into a stable cache/coalescing key
 * without mutating the upstream request path.
 */
export function canonicalizeCacheKey(path: string): string {
  const qIdx = path.indexOf("?");
  const rawPathname = qIdx === -1 ? path : path.slice(0, qIdx);
  const rawSearch = qIdx === -1 ? "" : path.slice(qIdx + 1);

  const trimmedPath =
    rawPathname.length > 1 ? rawPathname.replace(/\/+$/, "") : rawPathname;
  const segments = trimmedPath.split("/");
  for (let i = 1; i < segments.length; i++) {
    segments[i] = normalizePathSegment(segments[i]);
  }
  if (segments[1] === "lexicon" && segments[2]) {
    try {
      const decodedId = decodeURIComponent(segments[2]);
      const normId = normalizeLexiconId(decodedId);
      if (normId) {
        segments[2] = encodeURIComponent(normId);
      }
    } catch {
      // Leave malformed percent-encoding as-is
    }
  }
  const pathname = segments.join("/") || "/";

  const rawParams = new URLSearchParams(rawSearch);
  const entries: Array<[string, string]> = [];
  let hasTranslationParam = false;
  let hasTranslationsParam = false;

  for (const [rawKey, rawVal] of rawParams.entries()) {
    const key = rawKey.trim();
    if (!key) continue;

    if (
      key === "translation" ||
      key === "fallback" ||
      key === "source" ||
      key === "ref_versification" ||
      key === "target_versification"
    ) {
      const val = rawVal.trim().toLowerCase();
      if (key === "translation") {
        hasTranslationParam = true;
      }
      if (!val) {
        // Preserve empty params distinctly so invalid inputs (e.g. translation=)
        // never collide with valid omitted-param defaults.
        entries.push([key, ""]);
        continue;
      }
      if (key === "ref_versification" && val === "english") continue;
      entries.push([key, val]);
    } else if (key === "translations") {
      hasTranslationsParam = true;
      const parts = rawVal.split(",").map((part) => part.trim().toLowerCase());
      const allValid =
        parts.length > 0 && parts.every((id) => /^[a-z0-9][a-z0-9_-]*$/.test(id));
      if (allValid) {
        // Preserve caller order while canonicalizing case/whitespace and deduplicating valid IDs
        const unique: string[] = [];
        const seen = new Set<string>();
        for (const id of parts) {
          if (!seen.has(id)) {
            seen.add(id);
            unique.push(id);
          }
        }
        entries.push([key, unique.join(",")]);
      } else {
        // Preserve malformed or empty items distinctly so invalid inputs never collide with valid keys
        entries.push([key, parts.join(",")]);
      }
    } else if (key === "testament") {
      const val = rawVal.replace(/\s+/g, "").toUpperCase();
      // Preserve ALL and empty values distinctly — upstream rejects /books?testament=ALL with 400.
      entries.push([key, val]);
    } else if (key === "segments" || key === "words" || key === "footnotes") {
      const lower = rawVal.trim().toLowerCase();
      // Only normalize truthy flags accepted by upstream; preserve 0/false/no/empty
      // distinctly because upstream rejects them with 400 (or treats empty as off).
      if (lower === "1" || lower === "true" || lower === "yes") {
        entries.push([key, "1"]);
      } else {
        entries.push([key, lower]);
      }
    } else if (key === "offset") {
      const val = rawVal.trim();
      if (val === "0") continue;
      entries.push([key, val]);
    } else if (key === "ids" && pathname === "/lexicon") {
      const normalizedIds = Array.from(
        new Set(
          rawVal
            .split(",")
            .map((part) => {
              const trimmed = part.trim();
              if (!trimmed) return "";
              return normalizeLexiconId(trimmed) ?? trimmed.toUpperCase();
            })
            .filter(Boolean)
        )
      ).sort();
      entries.push([key, normalizedIds.join(",")]);
    } else if (key === "book") {
      entries.push([key, rawVal.trim()]);
    } else {
      entries.push([key, rawVal]);
    }
  }

  // Explicitly normalize the default translation ("web") only when translation (and batch translations) is omitted.
  const isBatchComparisonPath =
    hasTranslationsParam &&
    (pathname.startsWith("/verses/") || pathname.startsWith("/chapters/"));
  const usesDefaultWebTranslation =
    pathname.startsWith("/verses/") ||
    pathname.startsWith("/chapters/") ||
    pathname.startsWith("/cross-references/") ||
    pathname === "/search";
  if (usesDefaultWebTranslation && !hasTranslationParam && !isBatchComparisonPath) {
    entries.push(["translation", "web"]);
  }

  if (entries.length === 0) {
    return pathname;
  }

  entries.sort((a, b) => {
    if (a[0] < b[0]) return -1;
    if (a[0] > b[0]) return 1;
    if (a[1] < b[1]) return -1;
    if (a[1] > b[1]) return 1;
    return 0;
  });

  const sortedParams = new URLSearchParams();
  for (const [k, v] of entries) {
    sortedParams.append(k, v);
  }
  return `${pathname}?${sortedParams.toString()}`;
}

export function classifyCacheBucket(path: string): CacheBucket | null {
  const qIdx = path.indexOf("?");
  const pathname = qIdx === -1 ? path : path.slice(0, qIdx);
  if (pathname === "/translations" || pathname === "/books") {
    return "metadata";
  }
  if (
    pathname.startsWith("/cross-references/") ||
    pathname.startsWith("/verses/") ||
    pathname.startsWith("/chapters/") ||
    pathname === "/lexicon" ||
    pathname.startsWith("/lexicon/")
  ) {
    return "content";
  }
  if (pathname === "/search" && qIdx !== -1) {
    return "search";
  }
  // /random and unknown paths are never cached
  return null;
}

export function isApiError(data: unknown): data is ApiError {
  return (
    typeof data === "object" &&
    data !== null &&
    "error" in data &&
    typeof (data as ApiError).error === "string"
  );
}

export function apiErrorFromBody(body: unknown, fallback: string): ApiError {
  if (isApiError(body)) {
    return { error: body.error };
  }
  return { error: fallback };
}

export function isRateLimitError(data: ApiError): boolean {
  return data.rateLimited === true;
}

/** Parse Retry-After as delay-seconds or HTTP-date per RFC 7231. */
export function parseRetryAfter(header: string | null): number | undefined {
  if (!header) {
    return undefined;
  }

  const trimmed = header.trim();
  if (!trimmed) {
    return undefined;
  }

  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10);
  }

  const retryAt = Date.parse(trimmed);
  if (!Number.isNaN(retryAt)) {
    const secondsUntilRetry = Math.ceil((retryAt - Date.now()) / 1000);
    return Math.max(0, secondsUntilRetry);
  }

  return undefined;
}

export function formatRateLimitMessage(
  apiDetail?: string,
  retryAfterSeconds?: number
): string {
  let message: string;

  if (retryAfterSeconds !== undefined) {
    if (retryAfterSeconds <= 0) {
      message = "Rate limit exceeded. Please try again shortly.";
    } else {
      const unit = retryAfterSeconds === 1 ? "second" : "seconds";
      message = `Rate limit exceeded. Please try again in ${retryAfterSeconds} ${unit}.`;
    }
  } else {
    message = "Rate limit exceeded. Please try again later.";
  }

  if (apiDetail) {
    return `${message} (${apiDetail})`;
  }

  return message;
}

function rateLimitErrorFromResponse(
  response: Response,
  body: unknown,
  _text: string
): ApiError {
  const retryAfterSeconds = parseRetryAfter(response.headers.get("Retry-After"));
  const apiDetail = isApiError(body) ? body.error : undefined;

  const error: ApiError = {
    error: formatRateLimitMessage(apiDetail, retryAfterSeconds),
    rateLimited: true,
  };

  if (retryAfterSeconds !== undefined) {
    error.retryAfterSeconds = retryAfterSeconds;
  }

  return error;
}

export const GENERIC_NOT_FOUND = "The requested resource was not found";
export const GENERIC_UNAVAILABLE =
  "Bible API is temporarily unavailable. Please try again later.";
export const GENERIC_INVALID_RESPONSE = "Received an invalid response from Bible API";
export const GENERIC_EMPTY_RESPONSE = "Received an empty response from Bible API";
export const GENERIC_UNREACHABLE = "Unable to reach Bible API";
export const GENERIC_TIMEOUT = "The request timed out";
export const GENERIC_ABORTED = "The request was cancelled";
export const GENERIC_READ_FAILED = "Failed to read API response";
export const GENERIC_REQUEST_FAILED = "Unable to complete request";

export interface ApiErrorContext {
  reference?: string;
  book?: string;
  chapter?: number | string;
  query?: string;
  testament?: string;
  lexiconId?: string;
}

const NOT_FOUND_MESSAGES = new Set([
  GENERIC_NOT_FOUND,
  "not found",
  "Not Found",
]);

const TESTAMENT_LABELS: Record<string, string> = {
  OT: "Old Testament",
  NT: "New Testament",
  AP: "Apocrypha",
  "OT,NT": "Old and New Testaments",
  "OT,AP": "Old Testament and Apocrypha",
};

function formatTestamentLabel(testament?: string): string | undefined {
  if (!testament) {
    return undefined;
  }
  return TESTAMENT_LABELS[testament] ?? testament;
}

function isNotFoundMessage(message: string): boolean {
  return NOT_FOUND_MESSAGES.has(message);
}

function isUnavailableMessage(message: string): boolean {
  return (
    message === GENERIC_UNAVAILABLE ||
    message === GENERIC_UNREACHABLE ||
    message === GENERIC_READ_FAILED ||
    /temporarily unavailable/i.test(message) ||
    /unable to reach/i.test(message)
  );
}

/** Add tool-specific context to API errors without leaking internal details. */
export function formatApiError(data: ApiError, context?: ApiErrorContext): ApiError {
  if (!context) {
    return { ...data };
  }

  if (data.rateLimited === true) {
    return { ...data };
  }

  let message = data.error;
  const testamentLabel = formatTestamentLabel(context.testament);

  if (isNotFoundMessage(message)) {
    if (context.lexiconId) {
      message = `Could not find lexicon entry: ${context.lexiconId}`;
    } else if (context.reference) {
      message = `Could not find passage: ${context.reference}`;
    } else if (context.book !== undefined && context.chapter !== undefined) {
      message = `Could not find chapter: ${context.book} ${context.chapter}`;
    } else if (context.book !== undefined) {
      message = testamentLabel
        ? `Could not find a random verse in ${context.book} (${testamentLabel})`
        : `Could not find a random verse in ${context.book}`;
    } else if (context.query) {
      message = `Search failed for "${context.query}": no matching verses found`;
    } else if (testamentLabel) {
      message = `Could not list books for the ${testamentLabel}`;
    }
  } else if (context.query) {
    message = `Search failed for "${context.query}": ${message}`;
  } else if (context.lexiconId && isUnavailableMessage(message)) {
    message = `Unable to look up lexicon entry "${context.lexiconId}". ${message}`;
  } else if (context.reference && isUnavailableMessage(message)) {
    message = `Unable to look up passage "${context.reference}". ${message}`;
  } else if (
    context.book !== undefined &&
    context.chapter !== undefined &&
    isUnavailableMessage(message)
  ) {
    message = `Unable to look up ${context.book} ${context.chapter}. ${message}`;
  } else if (context.book !== undefined && isUnavailableMessage(message)) {
    message = testamentLabel
      ? `Unable to get a random verse from ${context.book} (${testamentLabel}). ${message}`
      : `Unable to get a random verse from ${context.book}. ${message}`;
  } else if (testamentLabel && isUnavailableMessage(message)) {
    message = `Unable to list books for the ${testamentLabel}. ${message}`;
  }

  return { ...data, error: message };
}

/** Standard MCP tool error response: contextualize then format. */
export function formatToolError(
  data: ApiError,
  context?: ApiErrorContext,
  options?: { includeStructuredContent?: boolean }
) {
  return formatMcpError(formatApiError(data, context), options);
}

export function formatMcpError(
  data: ApiError,
  options?: { includeStructuredContent?: boolean }
) {
  const result = {
    content: [{ type: "text" as const, text: `Error: ${data.error}` }],
    isError: true as const,
  };

  if (options?.includeStructuredContent) {
    return {
      ...result,
      structuredContent: {
        error: data.error,
        ...((data.rateLimited || data.retryable) && { retryable: true }),
      },
    };
  }

  return result;
}

/** True when a 2xx body has an `error` key whose value is not a string. */
function hasMalformedErrorField(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof (body as ApiError).error !== "string"
  );
}

/**
 * Only auto-retry 429 responses that explicitly specify a short Retry-After
 * within maxRetryDelayMs (default <= 5s). Long windows (e.g., 60s) or missing
 * Retry-After headers return promptly to avoid retry storms.
 */
export function shouldRetryRateLimit(
  retryAfterSeconds: number | undefined,
  maxRetryDelayMs: number = DEFAULT_MAX_RETRY_DELAY_MS
): boolean {
  return (
    retryAfterSeconds !== undefined &&
    retryAfterSeconds >= 0 &&
    retryAfterSeconds * 1000 <= maxRetryDelayMs
  );
}

/**
 * Compute wait time before retrying a 429, honoring Retry-After with a cap.
 * User-facing retryAfterSeconds may exceed actual sleep when Retry-After is large;
 * we cap per-retry delay to stay within Worker CPU limits.
 */
export function computeRetryDelayMs(
  retryAfterSeconds: number | undefined,
  attempt: number,
  options?: { retryBaseDelayMs?: number; maxRetryDelayMs?: number }
): number {
  const baseDelayMs = options?.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
  const maxDelayMs = options?.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;

  if (retryAfterSeconds !== undefined) {
    return Math.min(Math.max(0, retryAfterSeconds) * 1000, maxDelayMs);
  }

  const exponentialDelay = baseDelayMs * 2 ** attempt;
  return Math.min(exponentialDelay, maxDelayMs);
}

interface FetchOnceOptions {
  clientIp?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

interface FetchOnceOutcome<T> {
  data: T | ApiError;
  httpStatus?: number;
  cacheControl?: ParsedCacheControl;
  rawBytes?: number;
}

function isErrorWithName(err: unknown, name: string): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    (err as { name?: unknown }).name === name
  );
}

function isTimeoutError(err: unknown): boolean {
  return isErrorWithName(err, "TimeoutError");
}

function isAbortError(err: unknown): boolean {
  return isErrorWithName(err, "AbortError");
}

function abortedSignalError(signal?: AbortSignal): ApiError {
  if (isTimeoutError(signal?.reason)) {
    return { error: GENERIC_TIMEOUT, retryable: true };
  }
  return { error: GENERIC_ABORTED, aborted: true };
}

function combineAbortSignals(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number
): { signal: AbortSignal | undefined; cleanup: () => void } {
  const timeoutSignal =
    timeoutMs > 0 &&
    typeof AbortSignal !== "undefined" &&
    typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(timeoutMs)
      : undefined;

  if (!callerSignal) {
    return { signal: timeoutSignal, cleanup: () => {} };
  }
  if (!timeoutSignal) {
    return { signal: callerSignal, cleanup: () => {} };
  }
  if (typeof AbortSignal.any === "function") {
    return {
      signal: AbortSignal.any([callerSignal, timeoutSignal]),
      cleanup: () => {},
    };
  }

  const controller = new AbortController();
  const forwardAbort = (source: AbortSignal) => {
    if (!controller.signal.aborted) {
      controller.abort(source.reason);
    }
  };
  const onCallerAbort = () => forwardAbort(callerSignal);
  const onTimeoutAbort = () => forwardAbort(timeoutSignal);

  if (callerSignal.aborted) {
    onCallerAbort();
  } else if (timeoutSignal.aborted) {
    onTimeoutAbort();
  } else {
    callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    timeoutSignal.addEventListener("abort", onTimeoutAbort, { once: true });
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      callerSignal.removeEventListener("abort", onCallerAbort);
      timeoutSignal.removeEventListener("abort", onTimeoutAbort);
    },
  };
}

async function fetchOnce<T>(
  env: BibleApiEnv,
  fetchImpl: typeof fetch,
  path: string,
  options: FetchOnceOptions
): Promise<FetchOnceOutcome<T>> {
  if (options.signal?.aborted) {
    return { data: abortedSignalError(options.signal) };
  }

  const trimmedClientIp = options.clientIp?.trim();
  const { signal, cleanup } = combineAbortSignals(options.signal, options.timeoutMs);

  const init: RequestInit = {};
  if (trimmedClientIp) {
    init.headers = { "X-Lucet-Client-IP": trimmedClientIp };
  }
  if (signal) {
    init.signal = signal;
  }
  const hasInit = init.headers !== undefined || init.signal !== undefined;

  let response: Response;
  let text: string;
  try {
    try {
      if (env.BIBLE_API) {
        // Service binding: direct Worker-to-Worker communication (same Cloudflare account)
        // The URL host doesn't matter for service bindings - it's routed internally
        const url = `https://internal/v1${path}`;
        response = hasInit
          ? await env.BIBLE_API.fetch(url, init)
          : await env.BIBLE_API.fetch(url);
      } else {
        // Self-hosted HTTP API (cross-account or local development)
        const baseUrl = (env.BIBLE_API_URL || DEFAULT_BIBLE_API_URL).replace(/\/+$/, "");
        const url = `${baseUrl}/v1${path}`;
        response = hasInit ? await fetchImpl(url, init) : await fetchImpl(url);
      }
    } catch (err) {
      if (options.signal?.aborted) {
        return { data: abortedSignalError(options.signal) };
      }
      if (isTimeoutError(err) || isTimeoutError(signal?.reason)) {
        return { data: { error: GENERIC_TIMEOUT, retryable: true } };
      }
      if (isAbortError(err)) {
        return { data: { error: GENERIC_ABORTED, aborted: true } };
      }
      return { data: { error: GENERIC_UNREACHABLE, retryable: true } };
    }

    try {
      text = await response.text();
    } catch (err) {
      if (options.signal?.aborted) {
        return { data: abortedSignalError(options.signal) };
      }
      if (isTimeoutError(err) || isTimeoutError(signal?.reason)) {
        return { data: { error: GENERIC_TIMEOUT, retryable: true } };
      }
      if (isAbortError(err)) {
        return { data: { error: GENERIC_ABORTED, aborted: true } };
      }
      return { data: { error: GENERIC_READ_FAILED, retryable: true } };
    }
  } finally {
    cleanup();
  }

  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    if (response.ok) {
      return {
        data: { error: GENERIC_INVALID_RESPONSE, retryable: true },
        httpStatus: response.status,
      };
    }
    if (response.status === 429) {
      const rlError = rateLimitErrorFromResponse(response, null, text);
      errorHttpStatuses.set(rlError, response.status);
      return {
        data: rlError,
        httpStatus: response.status,
      };
    }
    // Use the same status policy for plain-text and structured HTTP errors.
    body = null;
  }

  if (!response.ok) {
    if (response.status === 429) {
      const rlError = rateLimitErrorFromResponse(response, body, text);
      errorHttpStatuses.set(rlError, response.status);
      return {
        data: rlError,
        httpStatus: response.status,
      };
    }
    const error = apiErrorFromBody(body, friendlyHttpStatusMessage(response.status));
    if (response.status === 408 || response.status >= 500) error.retryable = true;
    errorHttpStatuses.set(error, response.status);
    return { data: error, httpStatus: response.status };
  }

  if (body === null) {
    return {
      data: { error: GENERIC_EMPTY_RESPONSE, retryable: true },
      httpStatus: response.status,
    };
  }

  // Reject 2xx bodies with a non-string `error` field so callers do not
  // dereference `data.error` as a string. Other unexpected JSON shapes are
  // left to endpoint callers and `isApiError()`.
  if (hasMalformedErrorField(body)) {
    return {
      data: { error: GENERIC_INVALID_RESPONSE, retryable: true },
      httpStatus: response.status,
    };
  }

  return {
    data: body as T | ApiError,
    httpStatus: response.status,
    cacheControl: parseCacheControl(response.headers?.get("Cache-Control") ?? null),
    rawBytes: text.length * 2,
  };
}

export function friendlyHttpStatusMessage(status: number): string {
  switch (status) {
    case 400:
      return "Invalid request";
    case 401:
    case 403:
      return "Access denied";
    case 404:
      return GENERIC_NOT_FOUND;
    case 408:
      return GENERIC_TIMEOUT;
    case 429:
      return "Rate limit exceeded. Please try again later.";
    case 500:
    case 502:
    case 503:
    case 504:
      return GENERIC_UNAVAILABLE;
    default:
      if (status >= 500) {
        return GENERIC_UNAVAILABLE;
      }
      if (status >= 400) {
        return GENERIC_REQUEST_FAILED;
      }
      return GENERIC_INVALID_RESPONSE;
  }
}

export type FetchApi = <T>(
  path: string,
  requestOptions?: FetchApiRequestOptions
) => Promise<T | ApiError>;

export function createFetchApi(
  env: BibleApiEnv,
  fetchImpl: typeof fetch = fetch,
  options: FetchApiOptions = {}
): FetchApi {
  const maxRateLimitRetries = options.maxRateLimitRetries ?? DEFAULT_MAX_RATE_LIMIT_RETRIES;
  const retryBaseDelayMs = options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
  const maxRetryDelayMs = options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const totalTimeoutMs =
    options.totalTimeoutMs ?? Math.max(DEFAULT_TOTAL_TIMEOUT_MS, timeoutMs);
  const defaultClientIp = options.clientIp;
  const defaultSignal = options.signal;
  const customSleep = options.sleep;
  const enableCache = options.enableCache ?? true;
  const now = options.now ?? Date.now;

  const metadataTtlMs = options.cacheLimits?.metadataTtlMs ?? DEFAULT_METADATA_CACHE_TTL_MS;
  const metadataMaxTtlMs =
    options.cacheLimits?.metadataMaxTtlMs ??
    Math.max(DEFAULT_METADATA_CACHE_MAX_TTL_MS, metadataTtlMs);
  const contentTtlMs = options.cacheLimits?.contentTtlMs ?? DEFAULT_CONTENT_CACHE_TTL_MS;
  const contentMaxTtlMs =
    options.cacheLimits?.contentMaxTtlMs ??
    Math.max(DEFAULT_CONTENT_CACHE_MAX_TTL_MS, contentTtlMs);
  const searchTtlMs = options.cacheLimits?.searchTtlMs ?? DEFAULT_SEARCH_CACHE_TTL_MS;
  const searchMaxTtlMs =
    options.cacheLimits?.searchMaxTtlMs ??
    Math.max(DEFAULT_SEARCH_CACHE_MAX_TTL_MS, searchTtlMs);

  const caches: Record<CacheBucket, BoundedLruCache> | null = enableCache
    ? {
        metadata: new BoundedLruCache({
          maxEntries: options.cacheLimits?.metadata ?? DEFAULT_METADATA_CACHE_MAX,
          maxBytes: options.cacheLimits?.metadataMaxBytes ?? DEFAULT_METADATA_CACHE_MAX_BYTES,
          defaultTtlMs: metadataTtlMs,
          maxTtlMs: metadataMaxTtlMs,
          now,
        }),
        content: new BoundedLruCache({
          maxEntries: options.cacheLimits?.content ?? DEFAULT_CONTENT_CACHE_MAX,
          maxBytes: options.cacheLimits?.contentMaxBytes ?? DEFAULT_CONTENT_CACHE_MAX_BYTES,
          defaultTtlMs: contentTtlMs,
          maxTtlMs: contentMaxTtlMs,
          now,
        }),
        search: new BoundedLruCache({
          maxEntries: options.cacheLimits?.search ?? DEFAULT_SEARCH_CACHE_MAX,
          maxBytes: options.cacheLimits?.searchMaxBytes ?? DEFAULT_SEARCH_CACHE_MAX_BYTES,
          defaultTtlMs: searchTtlMs,
          maxTtlMs: searchMaxTtlMs,
          now,
        }),
      }
    : null;

  const inFlight = new Map<string, Promise<FetchOnceOutcome<unknown>>>();

  async function awaitPendingWithBudget(
    pending: Promise<FetchOnceOutcome<unknown>>,
    callerSignal: AbortSignal | undefined,
    deadline: number | null
  ): Promise<
    | { kind: "settled"; outcome: FetchOnceOutcome<unknown> }
    | { kind: "aborted"; error: ApiError }
    | { kind: "timeout"; error: ApiError }
  > {
    if (callerSignal?.aborted) {
      return { kind: "aborted", error: abortedSignalError(callerSignal) };
    }
    const remainingMs = deadline !== null ? deadline - now() : null;
    if (remainingMs !== null && remainingMs <= 0) {
      return { kind: "timeout", error: { error: GENERIC_TIMEOUT, retryable: true } };
    }

    return new Promise((resolve) => {
      let finished = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const cleanup = () => {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        callerSignal?.removeEventListener("abort", onAbort);
      };

      const onAbort = () => {
        if (!finished) {
          finished = true;
          cleanup();
          resolve({ kind: "aborted", error: abortedSignalError(callerSignal) });
        }
      };

      if (callerSignal) {
        callerSignal.addEventListener("abort", onAbort, { once: true });
      }
      if (remainingMs !== null) {
        timer = setTimeout(() => {
          if (!finished) {
            finished = true;
            cleanup();
            resolve({
              kind: "timeout",
              error: { error: GENERIC_TIMEOUT, retryable: true },
            });
          }
        }, remainingMs);
      }

      pending.then(
        (outcome) => {
          if (!finished) {
            finished = true;
            cleanup();
            if (callerSignal?.aborted) {
              resolve({ kind: "aborted", error: abortedSignalError(callerSignal) });
            } else {
              resolve({ kind: "settled", outcome });
            }
          }
        },
        () => {
          if (!finished) {
            finished = true;
            cleanup();
            resolve({
              kind: "settled",
              outcome: { data: { error: GENERIC_UNREACHABLE, retryable: true } },
            });
          }
        }
      );
    });
  }

  async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return false;
    if (!customSleep) {
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve(!signal?.aborted);
        }, ms);
        const onAbort = () => {
          clearTimeout(timer);
          resolve(false);
        };
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
    if (!signal) {
      await customSleep(ms);
      return true;
    }
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const onAbort = () => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      };
      signal.addEventListener("abort", onAbort, { once: true });
      customSleep(ms).then(
        () => {
          signal.removeEventListener("abort", onAbort);
          if (!settled) {
            settled = true;
            resolve(!signal.aborted);
          }
        },
        () => {
          signal.removeEventListener("abort", onAbort);
          if (!settled) {
            settled = true;
            resolve(false);
          }
        }
      );
    });
  }

  async function fetchWithRetries<T>(
    path: string,
    requestOptions?: FetchApiRequestOptions,
    explicitDeadline?: number | null
  ): Promise<FetchOnceOutcome<T>> {
    let lastRateLimitError: ApiError | undefined;
    const callerSignal = requestOptions?.signal ?? defaultSignal;
    const clientIp = requestOptions?.clientIp ?? defaultClientIp;
    const deadline =
      explicitDeadline !== undefined
        ? explicitDeadline
        : totalTimeoutMs > 0
          ? now() + totalTimeoutMs
          : null;

    for (let attempt = 0; attempt <= maxRateLimitRetries; attempt++) {
      if (callerSignal?.aborted) {
        return { data: abortedSignalError(callerSignal) };
      }

      let attemptTimeoutMs = timeoutMs;
      if (deadline !== null) {
        const remainingMs = deadline - now();
        if (remainingMs <= 0) {
          return {
            data: lastRateLimitError ?? { error: GENERIC_TIMEOUT, retryable: true },
          };
        }
        attemptTimeoutMs =
          timeoutMs > 0 ? Math.min(timeoutMs, remainingMs) : remainingMs;
      }

      const outcome = await fetchOnce<T>(env, fetchImpl, path, {
        clientIp,
        timeoutMs: attemptTimeoutMs,
        signal: callerSignal,
      });
      const result = outcome.data;

      if (!isApiError(result) || !isRateLimitError(result)) {
        return outcome;
      }

      lastRateLimitError = result;

      if (callerSignal?.aborted) {
        return { data: abortedSignalError(callerSignal) };
      }

      if (
        attempt >= maxRateLimitRetries ||
        !shouldRetryRateLimit(result.retryAfterSeconds, maxRetryDelayMs)
      ) {
        break;
      }

      const delayMs = computeRetryDelayMs(result.retryAfterSeconds, attempt, {
        retryBaseDelayMs,
        maxRetryDelayMs,
      });

      if (deadline !== null) {
        const remainingBeforeSleep = deadline - now();
        if (remainingBeforeSleep <= delayMs) {
          break;
        }
      }

      const completed = await sleepWithAbort(delayMs, callerSignal);
      if (!completed) {
        return { data: abortedSignalError(callerSignal) };
      }
    }

    return { data: lastRateLimitError! };
  }

  return async function fetchApi<T>(
    path: string,
    requestOptions?: FetchApiRequestOptions
  ): Promise<T | ApiError> {
    const callerSignal = requestOptions?.signal ?? defaultSignal;
    if (callerSignal?.aborted) {
      return abortedSignalError(callerSignal);
    }

    const requestDeadline = totalTimeoutMs > 0 ? now() + totalTimeoutMs : null;
    const cacheKey = caches ? canonicalizeCacheKey(path) : path;
    const bucket = caches ? classifyCacheBucket(cacheKey) : null;
    if (caches && bucket) {
      const cached = caches[bucket].get(cacheKey);
      if (cached !== undefined) {
        return cached as T;
      }
      const pending = inFlight.get(cacheKey);
      if (pending) {
        const waited = await awaitPendingWithBudget(
          pending,
          callerSignal,
          requestDeadline
        );
        if (waited.kind !== "settled") {
          return waited.error;
        }
        const sharedOutcome = waited.outcome;
        const shared = sharedOutcome.data as T | ApiError;
        // Never propagate another caller's per-IP 429, 400, timeout, or cancellation error.
        if (
          isApiError(shared) &&
          (shared.rateLimited ||
            shared.aborted ||
            sharedOutcome.httpStatus === 400 ||
            shared.error === GENERIC_TIMEOUT ||
            shared.error === GENERIC_ABORTED)
        ) {
          return (await fetchWithRetries<T>(path, requestOptions, requestDeadline)).data;
        }
        return shared;
      }
    }

    const promise = fetchWithRetries<T>(path, requestOptions, requestDeadline).then(
      (outcome) => {
        if (caches && bucket && !isApiError(outcome.data)) {
          const ttlMs = caches[bucket].resolveTtlMs(outcome.cacheControl);
          if (ttlMs !== null) {
            caches[bucket].set(cacheKey, outcome.data, {
              ttlMs,
              approxValueBytes: outcome.rawBytes,
            });
          }
        }
        return outcome;
      }
    );

    if (caches && bucket) {
      inFlight.set(cacheKey, promise);
      try {
        return (await promise).data;
      } finally {
        inFlight.delete(cacheKey);
      }
    }

    return (await promise).data;
  };
}

/**
 * Normalize a Strong's lexicon ID (e.g., "g0025" → "G25", "h1254a" → "H1254A").
 * Delegates to the canonical implementation in scripture-contracts.ts.
 * Returns undefined for invalid IDs.
 */
export function normalizeLexiconId(raw: string): string | undefined {
  return normalizeContractLexiconId(raw) ?? undefined;
}

export function buildLexiconOccurrencesPath(
  id: string,
  options: LexiconOccurrencesOptions = {}
): string {
  const normalizedId = normalizeLexiconId(id) ?? id.trim().toUpperCase();
  const params = new URLSearchParams();
  const translation = options.translation?.trim().toLowerCase();
  if (translation) params.set("translation", translation);
  if (options.source) params.set("source", options.source);
  const book = options.book?.trim();
  if (book) params.set("book", book);
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  if (options.offset !== undefined) params.set("offset", String(options.offset));

  const query = params.toString();
  return `/lexicon/${encodeURIComponent(normalizedId)}/occurrences${query ? `?${query}` : ""}`;
}

export function getLexiconOccurrences(
  fetchApi: FetchApi,
  id: string,
  options: LexiconOccurrencesOptions = {},
  clientIp?: string
): Promise<LexiconOccurrencesResponse | ApiError> {
  const path = buildLexiconOccurrencesPath(id, options);
  const requestOptions: FetchApiRequestOptions | undefined = clientIp
    ? { clientIp }
    : undefined;
  return fetchApi<LexiconOccurrencesResponse>(path, requestOptions);
}

export function buildCrossReferencesPath(
  reference: string,
  options: CrossReferencesOptions = {}
): string {
  const params = new URLSearchParams();
  const translation = options.translation?.trim().toLowerCase();
  if (translation) {
    params.set("translation", translation);
    if (CROSS_REFERENCES_FALLBACK_TRANSLATIONS.has(translation)) {
      params.set("fallback", CROSS_REFERENCES_FALLBACK_TRANSLATION);
    }
    if (translation === "wlc") {
      params.set("target_versification", "wlc");
    }
  }
  if (options.limit !== undefined) {
    params.set("limit", String(options.limit));
  }
  if (options.offset !== undefined && options.offset > 0) {
    params.set("offset", String(options.offset));
  }
  if (options.refVersification === "wlc") {
    params.set("ref_versification", "wlc");
  }

  const query = params.toString();
  return `/cross-references/${encodeURIComponent(reference)}${query ? `?${query}` : ""}`;
}

export function getCrossReferences(
  fetchApi: FetchApi,
  reference: string,
  options: CrossReferencesOptions = {},
  clientIp?: string
): Promise<CrossReferencesResponse | ApiError> {
  const path = buildCrossReferencesPath(reference, options);
  const requestOptions: FetchApiRequestOptions | undefined = clientIp
    ? { clientIp }
    : undefined;
  return fetchApi<CrossReferencesResponse>(path, requestOptions);
}
