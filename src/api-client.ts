export interface ApiError {
  error: string;
  rateLimited?: boolean;
  retryable?: boolean;
  retryAfterSeconds?: number;
}

export type LexiconSource = "wlc" | "sblgnt" | "tcgnt";
export type RefVersification = "english" | "wlc";

export const SINGLE_TESTAMENT_TRANSLATIONS = new Set<string>([
  "wlc",
  "sblgnt",
  "tcgnt",
]);
export const CROSS_REFERENCES_FALLBACK_TRANSLATION = "bsb";
export const CROSS_REFERENCES_MAX_LIMIT = 25;
export const CROSS_REFERENCES_MAX_OFFSET = 100;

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
  searchTtlMs?: number;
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
  /** Override cache sizes and TTLs (mainly for tests). */
  cacheLimits?: CacheLimits;
  /** Injectable clock for TTL tests; defaults to Date.now. */
  now?: () => number;
  /** End-user client IP (from cf-connecting-ip) to forward as X-Lucet-Client-IP. */
  clientIp?: string;
  /** Bounded timeout in ms for upstream Bible API requests (default 15000ms). */
  timeoutMs?: number;
  /** Optional caller AbortSignal for upstream Bible API requests. */
  signal?: AbortSignal;
}

export interface FetchApiRequestOptions {
  /** Per-request end-user client IP (from cf-connecting-ip) to forward as X-Lucet-Client-IP. */
  clientIp?: string;
  /** Per-request caller AbortSignal; overrides default timeout when provided. */
  signal?: AbortSignal;
}

export const DEFAULT_BIBLE_API_URL = "http://localhost:8787";
export const DEFAULT_MAX_RATE_LIMIT_RETRIES = 2;
export const DEFAULT_RETRY_BASE_DELAY_MS = 500;
export const DEFAULT_MAX_RETRY_DELAY_MS = 5000;
export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;
export const DEFAULT_METADATA_CACHE_MAX = 16;
export const DEFAULT_CONTENT_CACHE_MAX = 128;
export const DEFAULT_SEARCH_CACHE_MAX = 64;
export const DEFAULT_SEARCH_CACHE_TTL_MS = 300_000;

interface CacheEntry {
  value: unknown;
  expiresAt: number | null;
}

type CacheBucket = "metadata" | "content" | "search";

class BoundedLruCache {
  private readonly store = new Map<string, CacheEntry>();
  private readonly maxEntries: number;
  private readonly ttlMs: number | null;
  private readonly now: () => number;

  constructor(maxEntries: number, ttlMs: number | null, now: () => number) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.now = now;
  }

  get(key: string): unknown | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt !== null && this.now() >= entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh recency (Map preserves insertion order)
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: unknown): void {
    if (this.maxEntries <= 0) return;
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    const expiresAt = this.ttlMs === null ? null : this.now() + this.ttlMs;
    this.store.set(key, { value, expiresAt });
  }
}

export function classifyCacheBucket(path: string): CacheBucket | null {
  if (path === "/translations" || path === "/books" || path.startsWith("/books?")) {
    return "metadata";
  }
  if (
    path.startsWith("/cross-references/") ||
    path.startsWith("/verses/") ||
    path.startsWith("/chapters/") ||
    path.startsWith("/lexicon")
  ) {
    return "content";
  }
  if (path.startsWith("/search?")) {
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

async function fetchOnce<T>(
  env: BibleApiEnv,
  fetchImpl: typeof fetch,
  path: string,
  options: FetchOnceOptions
): Promise<T | ApiError> {
  let response: Response;

  const trimmedClientIp = options.clientIp?.trim();
  const signal =
    options.signal ??
    (options.timeoutMs > 0 &&
    typeof AbortSignal !== "undefined" &&
    typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(options.timeoutMs)
      : undefined);

  const init: RequestInit = {};
  if (trimmedClientIp) {
    init.headers = { "X-Lucet-Client-IP": trimmedClientIp };
  }
  if (signal) {
    init.signal = signal;
  }
  const hasInit = init.headers !== undefined || init.signal !== undefined;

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
    if (
      typeof err === "object" &&
      err !== null &&
      "name" in err &&
      (err as { name?: unknown }).name === "TimeoutError"
    ) {
      return { error: GENERIC_TIMEOUT, retryable: true };
    }
    return { error: GENERIC_UNREACHABLE, retryable: true };
  }

  let text: string;
  try {
    text = await response.text();
  } catch {
    return { error: GENERIC_READ_FAILED, retryable: true };
  }

  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    if (response.ok) {
      return { error: GENERIC_INVALID_RESPONSE, retryable: true };
    }
    if (response.status === 429) {
      return rateLimitErrorFromResponse(response, null, text);
    }
    // Use the same status policy for plain-text and structured HTTP errors.
    body = null;
  }

  if (!response.ok) {
    if (response.status === 429) {
      return rateLimitErrorFromResponse(response, body, text);
    }
    const error = apiErrorFromBody(body, friendlyHttpStatusMessage(response.status));
    if (response.status === 408 || response.status >= 500) error.retryable = true;
    return error;
  }

  if (body === null) {
    return { error: GENERIC_EMPTY_RESPONSE, retryable: true };
  }

  // Reject 2xx bodies with a non-string `error` field so callers do not
  // dereference `data.error` as a string. Other unexpected JSON shapes are
  // left to endpoint callers and `isApiError()`.
  if (hasMalformedErrorField(body)) {
    return { error: GENERIC_INVALID_RESPONSE, retryable: true };
  }

  return body as T | ApiError;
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
  const defaultClientIp = options.clientIp;
  const defaultSignal = options.signal;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const enableCache = options.enableCache ?? true;
  const now = options.now ?? Date.now;

  const caches: Record<CacheBucket, BoundedLruCache> | null = enableCache
    ? {
        metadata: new BoundedLruCache(
          options.cacheLimits?.metadata ?? DEFAULT_METADATA_CACHE_MAX,
          null,
          now
        ),
        content: new BoundedLruCache(
          options.cacheLimits?.content ?? DEFAULT_CONTENT_CACHE_MAX,
          null,
          now
        ),
        search: new BoundedLruCache(
          options.cacheLimits?.search ?? DEFAULT_SEARCH_CACHE_MAX,
          options.cacheLimits?.searchTtlMs ?? DEFAULT_SEARCH_CACHE_TTL_MS,
          now
        ),
      }
    : null;

  const inFlight = new Map<string, Promise<unknown>>();

  async function fetchWithRetries<T>(
    path: string,
    requestOptions?: FetchApiRequestOptions
  ): Promise<T | ApiError> {
    let lastRateLimitError: ApiError | undefined;
    const fetchOptions: FetchOnceOptions = {
      clientIp: requestOptions?.clientIp ?? defaultClientIp,
      timeoutMs,
      signal: requestOptions?.signal ?? defaultSignal,
    };

    for (let attempt = 0; attempt <= maxRateLimitRetries; attempt++) {
      const result = await fetchOnce<T>(env, fetchImpl, path, fetchOptions);

      if (!isApiError(result) || !isRateLimitError(result)) {
        return result;
      }

      lastRateLimitError = result;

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
      await sleep(delayMs);
    }

    return lastRateLimitError!;
  }

  return async function fetchApi<T>(
    path: string,
    requestOptions?: FetchApiRequestOptions
  ): Promise<T | ApiError> {
    const bucket = caches ? classifyCacheBucket(path) : null;
    if (caches && bucket) {
      const cached = caches[bucket].get(path);
      if (cached !== undefined) {
        return cached as T;
      }
      const pending = inFlight.get(path);
      if (pending) {
        const shared = (await pending) as T | ApiError;
        // Never propagate another caller's per-IP 429 or timeout error across clients.
        if (isApiError(shared) && (shared.rateLimited || shared.error === GENERIC_TIMEOUT)) {
          return fetchWithRetries<T>(path, requestOptions);
        }
        return shared;
      }
    }

    const promise = fetchWithRetries<T>(path, requestOptions).then((result) => {
      if (caches && bucket && !isApiError(result)) {
        caches[bucket].set(path, result);
      }
      return result;
    });

    if (caches && bucket) {
      inFlight.set(path, promise);
      try {
        return await promise;
      } finally {
        inFlight.delete(path);
      }
    }

    return promise;
  };
}

/**
 * Normalize a Strong's lexicon ID (e.g., "g0025" → "G25", "h1254a" → "H1254A").
 * Returns undefined for invalid IDs.
 */
export function normalizeLexiconId(raw: string): string | undefined {
  const match = raw.trim().match(/^(?:([G])0*(\d{1,5})|([H])0*(\d{1,5})([A-Z])?)$/i);
  if (!match) return undefined;
  const [prefix, digits, suffix = ""] = match[1]
    ? [match[1], match[2]!, ""]
    : [match[3]!, match[4]!, match[5] ?? ""];
  const numeric = Number.parseInt(digits, 10);
  if (!Number.isInteger(numeric) || numeric <= 0) return undefined;
  return `${prefix.toUpperCase()}${numeric}${suffix.toUpperCase()}`;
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
    if (SINGLE_TESTAMENT_TRANSLATIONS.has(translation)) {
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
