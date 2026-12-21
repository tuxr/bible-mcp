import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  apiErrorFromBody,
  buildCrossReferencesPath,
  buildLexiconOccurrencesPath,
  canonicalizeCacheKey,
  classifyCacheBucket,
  computeRetryDelayMs,
  createFetchApi,
  DEFAULT_CONTENT_CACHE_MAX_TTL_MS,
  DEFAULT_CONTENT_CACHE_TTL_MS,
  DEFAULT_MAX_RATE_LIMIT_RETRIES,
  DEFAULT_METADATA_CACHE_MAX_TTL_MS,
  DEFAULT_METADATA_CACHE_TTL_MS,
  formatApiError,
  formatMcpError,
  formatRateLimitMessage,
  formatToolError,
  friendlyHttpStatusMessage,
  GENERIC_ABORTED,
  GENERIC_EMPTY_RESPONSE,
  GENERIC_INVALID_RESPONSE,
  GENERIC_NOT_FOUND,
  GENERIC_TIMEOUT,
  GENERIC_UNREACHABLE,
  GENERIC_UNAVAILABLE,
  getApiErrorHttpStatus,
  getCrossReferences,
  getLexiconOccurrences,
  isApiError,
  isRateLimitError,
  normalizeLexiconId,
  parseCacheControl,
  parseRetryAfter,
  shouldRetryRateLimit,
  type CrossReferencesResponse,
  type LexiconOccurrencesResponse,
} from "./api-client.ts";
import { createTestFetchApi, mockResponse } from "./test-helpers.ts";

describe("isApiError", () => {
  it("returns true for objects with a string error field", () => {
    assert.equal(isApiError({ error: "not found" }), true);
  });

  it("returns false for objects with non-string error fields", () => {
    assert.equal(isApiError({ error: 123 }), false);
    assert.equal(isApiError({ error: null }), false);
  });

  it("returns false for null and primitives", () => {
    assert.equal(isApiError(null), false);
    assert.equal(isApiError("error"), false);
  });
});

describe("parseRetryAfter", () => {
  it("parses integer delay-seconds values", () => {
    assert.equal(parseRetryAfter("60"), 60);
  });

  it("parses HTTP-date values as seconds until retry", () => {
    const retryAt = new Date(Date.now() + 90_000);
    const seconds = parseRetryAfter(retryAt.toUTCString());
    assert.ok(seconds !== undefined);
    assert.ok(seconds >= 89 && seconds <= 91);
  });

  it("returns undefined for missing or invalid values", () => {
    assert.equal(parseRetryAfter(null), undefined);
    assert.equal(parseRetryAfter(""), undefined);
    assert.equal(parseRetryAfter("not-a-date"), undefined);
  });
});

describe("formatRateLimitMessage", () => {
  it("includes retry timing when Retry-After is present", () => {
    assert.equal(
      formatRateLimitMessage(undefined, 30),
      "Rate limit exceeded. Please try again in 30 seconds."
    );
  });

  it("uses a fallback message when Retry-After is absent", () => {
    assert.equal(
      formatRateLimitMessage(),
      "Rate limit exceeded. Please try again later."
    );
  });

  it("incorporates API detail while staying user-friendly", () => {
    assert.equal(
      formatRateLimitMessage("too many requests", 10),
      "Rate limit exceeded. Please try again in 10 seconds. (too many requests)"
    );
  });
});

describe("isRateLimitError", () => {
  it("detects rate-limited API errors", () => {
    assert.equal(isRateLimitError({ error: "Rate limit exceeded", rateLimited: true }), true);
    assert.equal(isRateLimitError({ error: "not found" }), false);
  });
});

describe("formatMcpError", () => {
  it("formats MCP tool errors consistently", () => {
    assert.deepEqual(formatMcpError({ error: "not found" }), {
      content: [{ type: "text", text: "Error: not found" }],
      isError: true,
    });
  });

  it("can include structured content for MCP apps", () => {
    assert.deepEqual(
      formatMcpError({ error: "not found" }, { includeStructuredContent: true }),
      {
        content: [{ type: "text", text: "Error: not found" }],
        structuredContent: { error: "not found" },
        isError: true,
      }
    );
  });
});

describe("formatApiError", () => {
  it("contextualizes not-found errors for passages", () => {
    assert.deepEqual(
      formatApiError({ error: GENERIC_NOT_FOUND }, { reference: "John 3:16" }),
      { error: "Could not find passage: John 3:16" }
    );
  });

  it("contextualizes not-found errors for chapters", () => {
    assert.deepEqual(
      formatApiError({ error: "not found" }, { book: "Genesis", chapter: 99 }),
      { error: "Could not find chapter: Genesis 99" }
    );
  });

  it("contextualizes not-found errors for string chapters", () => {
    assert.deepEqual(
      formatApiError({ error: GENERIC_NOT_FOUND }, { book: "Genesis", chapter: "99" }),
      { error: "Could not find chapter: Genesis 99" }
    );
  });

  it("adds query context to search failures", () => {
    assert.deepEqual(
      formatApiError({ error: GENERIC_UNAVAILABLE }, { query: "love" }),
      {
        error:
          'Search failed for "love": Bible API is temporarily unavailable. Please try again later.',
      }
    );
  });

  it("contextualizes not-found search errors", () => {
    assert.deepEqual(
      formatApiError({ error: GENERIC_NOT_FOUND }, { query: "zzzznotreal" }),
      { error: 'Search failed for "zzzznotreal": no matching verses found' }
    );
  });

  it("contextualizes not-found errors for testament-filtered book lists", () => {
    assert.deepEqual(
      formatApiError({ error: GENERIC_NOT_FOUND }, { testament: "OT" }),
      { error: "Could not list books for the Old Testament" }
    );
  });

  it("contextualizes not-found errors for book-only random verse filters", () => {
    assert.deepEqual(
      formatApiError({ error: GENERIC_NOT_FOUND }, { book: "PSA" }),
      { error: "Could not find a random verse in PSA" }
    );
  });

  it("contextualizes not-found errors for book and testament random verse filters", () => {
    assert.deepEqual(
      formatApiError({ error: GENERIC_NOT_FOUND }, { book: "PSA", testament: "OT" }),
      { error: "Could not find a random verse in PSA (Old Testament)" }
    );
  });

  it("contextualizes unavailable errors for passages", () => {
    assert.deepEqual(
      formatApiError({ error: GENERIC_UNREACHABLE }, { reference: "John 3:16" }),
      {
        error: `Unable to look up passage "John 3:16". ${GENERIC_UNREACHABLE}`,
      }
    );
  });

  it("contextualizes unavailable errors for chapters", () => {
    assert.deepEqual(
      formatApiError({ error: GENERIC_UNAVAILABLE }, { book: "Genesis", chapter: 1 }),
      {
        error: `Unable to look up Genesis 1. ${GENERIC_UNAVAILABLE}`,
      }
    );
  });

  it("contextualizes unavailable errors for testament-filtered book lists", () => {
    assert.deepEqual(
      formatApiError({ error: GENERIC_UNAVAILABLE }, { testament: "NT" }),
      {
        error: `Unable to list books for the New Testament. ${GENERIC_UNAVAILABLE}`,
      }
    );
  });

  it("contextualizes unavailable errors for book-only random verse filters", () => {
    assert.deepEqual(
      formatApiError({ error: GENERIC_UNAVAILABLE }, { book: "PSA" }),
      {
        error: `Unable to get a random verse from PSA. ${GENERIC_UNAVAILABLE}`,
      }
    );
  });

  it("preserves rate-limit metadata when adding context", () => {
    assert.deepEqual(
      formatApiError(
        {
          error: "Rate limit exceeded. Please try again in 10 seconds.",
          rateLimited: true,
          retryAfterSeconds: 10,
        },
        { reference: "John 3:16" }
      ),
      {
        error: "Rate limit exceeded. Please try again in 10 seconds.",
        rateLimited: true,
        retryAfterSeconds: 10,
      }
    );
  });

  it("does not rewrite rate-limit errors for search context", () => {
    assert.deepEqual(
      formatApiError(
        {
          error: "Rate limit exceeded. Please try again in 10 seconds.",
          rateLimited: true,
          retryAfterSeconds: 10,
        },
        { query: "love" }
      ),
      {
        error: "Rate limit exceeded. Please try again in 10 seconds.",
        rateLimited: true,
        retryAfterSeconds: 10,
      }
    );
  });

  it("preserves specific API not-found wording outside the allowlist", () => {
    const apiMessage = "Verse not found in requested translation";
    assert.deepEqual(
      formatApiError({ error: apiMessage }, { reference: "John 3:16" }),
      { error: apiMessage }
    );
  });

  it("prefers reference context over book, chapter, and query", () => {
    assert.deepEqual(
      formatApiError(
        { error: GENERIC_NOT_FOUND },
        {
          reference: "John 3:16",
          book: "Genesis",
          chapter: 1,
          query: "love",
        }
      ),
      { error: "Could not find passage: John 3:16" }
    );
  });

  it("returns the original error when no context is provided", () => {
    assert.deepEqual(formatApiError({ error: GENERIC_UNAVAILABLE }), {
      error: GENERIC_UNAVAILABLE,
    });
  });
});

describe("friendlyHttpStatusMessage", () => {
  const cases: Array<[number, string]> = [
    [400, "Invalid request"],
    [401, "Access denied"],
    [403, "Access denied"],
    [404, GENERIC_NOT_FOUND],
    [408, "The request timed out"],
    [429, "Rate limit exceeded. Please try again later."],
    [500, GENERIC_UNAVAILABLE],
    [502, GENERIC_UNAVAILABLE],
    [503, GENERIC_UNAVAILABLE],
    [504, GENERIC_UNAVAILABLE],
    [418, "Unable to complete request"],
    [599, GENERIC_UNAVAILABLE],
  ];

  for (const [status, expected] of cases) {
    it(`maps HTTP ${status} to a friendly message`, () => {
      assert.equal(friendlyHttpStatusMessage(status), expected);
    });
  }
});

describe("formatToolError", () => {
  it("composes contextualized MCP tool errors", () => {
    assert.deepEqual(formatToolError({ error: GENERIC_NOT_FOUND }, { reference: "John 3:16" }), {
      content: [{ type: "text", text: "Error: Could not find passage: John 3:16" }],
      isError: true,
    });
  });

  it("exposes a retry hint only to the embedded app for transient failures", () => {
    const failure = { error: GENERIC_TIMEOUT, retryable: true };
    const app = formatToolError(failure, { reference: "John 3" }, { includeStructuredContent: true });
    assert.ok("structuredContent" in app);
    assert.deepEqual(app.structuredContent, { error: GENERIC_TIMEOUT, retryable: true });
    assert.equal("structuredContent" in formatToolError(failure), false);
  });

  it("includes structured content for MCP apps", () => {
    assert.deepEqual(
      formatToolError(
        { error: GENERIC_NOT_FOUND },
        { reference: "John 3:16" },
        { includeStructuredContent: true }
      ),
      {
        content: [{ type: "text", text: "Error: Could not find passage: John 3:16" }],
        structuredContent: { error: "Could not find passage: John 3:16" },
        isError: true,
      }
    );
  });
});

describe("tool error responses", () => {
  const toolCases: Array<{
    tool: string;
    apiError: { error: string };
    context: Parameters<typeof formatToolError>[1];
    expectedMessage: string;
  }> = [
    {
      tool: "get_verse",
      apiError: { error: GENERIC_NOT_FOUND },
      context: { reference: "John 3:16" },
      expectedMessage: "Could not find passage: John 3:16",
    },
    {
      tool: "get_chapter",
      apiError: { error: GENERIC_NOT_FOUND },
      context: { book: "Genesis", chapter: 99 },
      expectedMessage: "Could not find chapter: Genesis 99",
    },
    {
      tool: "search_bible",
      apiError: { error: GENERIC_UNAVAILABLE },
      context: { query: "love" },
      expectedMessage:
        'Search failed for "love": Bible API is temporarily unavailable. Please try again later.',
    },
    {
      tool: "list_books",
      apiError: { error: GENERIC_UNAVAILABLE },
      context: { testament: "OT" },
      expectedMessage:
        "Unable to list books for the Old Testament. Bible API is temporarily unavailable. Please try again later.",
    },
    {
      tool: "get_random_verse",
      apiError: { error: GENERIC_NOT_FOUND },
      context: { book: "PSA", testament: "OT" },
      expectedMessage: "Could not find a random verse in PSA (Old Testament)",
    },
    {
      tool: "read_bible",
      apiError: { error: GENERIC_NOT_FOUND },
      context: { reference: "Romans 8:28" },
      expectedMessage: "Could not find passage: Romans 8:28",
    },
    {
      tool: "list_translations",
      apiError: { error: GENERIC_UNAVAILABLE },
      context: undefined,
      expectedMessage: GENERIC_UNAVAILABLE,
    },
  ];

  for (const { tool, apiError, context, expectedMessage } of toolCases) {
    it(`formats ${tool} errors for MCP clients`, () => {
      const result = formatToolError(apiError, context);
      assert.deepEqual(result, {
        content: [{ type: "text", text: `Error: ${expectedMessage}` }],
        isError: true,
      });
    });
  }
});

describe("apiErrorFromBody", () => {
  it("extracts string error fields from the body", () => {
    assert.deepEqual(apiErrorFromBody({ error: "rate limited" }, "fallback"), {
      error: "rate limited",
    });
  });

  it("uses fallback when the body is not a valid API error", () => {
    assert.deepEqual(apiErrorFromBody({ error: 123 }, "fallback"), {
      error: "fallback",
    });
  });
});

describe("computeRetryDelayMs", () => {
  it("uses Retry-After seconds converted to milliseconds", () => {
    assert.equal(computeRetryDelayMs(3, 0), 3000);
  });

  it("caps Retry-After delay at maxRetryDelayMs", () => {
    assert.equal(
      computeRetryDelayMs(120, 0, { maxRetryDelayMs: 5000 }),
      5000
    );
  });

  it("treats zero Retry-After as immediate retry", () => {
    assert.equal(computeRetryDelayMs(0, 0), 0);
  });

  it("uses exponential backoff when Retry-After is absent", () => {
    assert.equal(
      computeRetryDelayMs(undefined, 0, { retryBaseDelayMs: 500 }),
      500
    );
    assert.equal(
      computeRetryDelayMs(undefined, 1, { retryBaseDelayMs: 500 }),
      1000
    );
    assert.equal(
      computeRetryDelayMs(undefined, 2, { retryBaseDelayMs: 500, maxRetryDelayMs: 1200 }),
      1200
    );
  });
});

describe("createFetchApi rate-limit retries", () => {
  it("retries after 429 and returns success when the next attempt succeeds", async () => {
    let callCount = 0;
    const fetchApi = createFetchApi(
      {},
      async () => {
        callCount++;
        if (callCount === 1) {
          return mockResponse({
            ok: false,
            status: 429,
            statusText: "Too Many Requests",
            body: "",
            headers: { "Retry-After": "1" },
          });
        }
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: '{"reference":"John 3:16"}',
        });
      },
      {
        maxRateLimitRetries: 2,
        sleep: async () => {},
      }
    );

    const result = await fetchApi<{ reference: string }>("/verses/John%203:16");

    assert.equal(callCount, 2);
    assert.deepEqual(result, { reference: "John 3:16" });
  });

  it("returns the last rate-limit error after exhausting retries", async () => {
    let callCount = 0;
    const delays: number[] = [];
    const fetchApi = createFetchApi(
      {},
      async () => {
        callCount++;
        return mockResponse({
          ok: false,
          status: 429,
          statusText: "Too Many Requests",
          body: "",
          headers: { "Retry-After": "2" },
        });
      },
      {
        maxRateLimitRetries: 2,
        sleep: async (ms) => {
          delays.push(ms);
        },
      }
    );

    const result = await fetchApi("/test");

    assert.equal(callCount, DEFAULT_MAX_RATE_LIMIT_RETRIES + 1);
    assert.deepEqual(result, {
      error: "Rate limit exceeded. Please try again in 2 seconds.",
      rateLimited: true,
      retryAfterSeconds: 2,
    });
    assert.deepEqual(delays, [2000, 2000]);
  });

  it("does not retry non-rate-limit errors", async () => {
    let callCount = 0;
    const fetchApi = createFetchApi(
      {},
      async () => {
        callCount++;
        return mockResponse({
          ok: false,
          status: 404,
          statusText: "Not Found",
          body: "",
        });
      },
      {
        maxRateLimitRetries: 2,
        sleep: async () => {
          throw new Error("sleep should not be called");
        },
      }
    );

    const result = await fetchApi("/test");

    assert.equal(callCount, 1);
    assert.deepEqual(result, { error: GENERIC_NOT_FOUND });
  });

  it("returns promptly without retrying when Retry-After is absent on 429", async () => {
    let callCount = 0;
    const fetchApi = createFetchApi(
      {},
      async () => {
        callCount++;
        return mockResponse({
          ok: false,
          status: 429,
          statusText: "Too Many Requests",
          body: "",
        });
      },
      {
        maxRateLimitRetries: 2,
        sleep: async () => {
          throw new Error("sleep should not be called without short Retry-After");
        },
      }
    );

    const result = await fetchApi("/test");

    assert.equal(callCount, 1);
    assert.deepEqual(result, {
      error: "Rate limit exceeded. Please try again later.",
      rateLimited: true,
    });
  });

  it("returns promptly without a retry storm when Retry-After exceeds 5s (e.g., 60s window)", async () => {
    let callCount = 0;
    const fetchApi = createFetchApi(
      {},
      async () => {
        callCount++;
        return mockResponse({
          ok: false,
          status: 429,
          statusText: "Too Many Requests",
          body: '{"error":"Rate limit exceeded"}',
          headers: { "Retry-After": "60" },
        });
      },
      {
        maxRateLimitRetries: 2,
        sleep: async () => {
          throw new Error("sleep should not be called for 60s Retry-After");
        },
      }
    );

    const result = await fetchApi("/search?q=love");

    assert.equal(callCount, 1);
    assert.deepEqual(result, {
      error: "Rate limit exceeded. Please try again in 60 seconds. (Rate limit exceeded)",
      rateLimited: true,
      retryAfterSeconds: 60,
    });
  });

  it("retries when Retry-After is exactly at the 5s maxRetryDelayMs boundary", async () => {
    let callCount = 0;
    const delays: number[] = [];
    const fetchApi = createFetchApi(
      {},
      async () => {
        callCount++;
        if (callCount === 1) {
          return mockResponse({
            ok: false,
            status: 429,
            statusText: "Too Many Requests",
            body: "",
            headers: { "Retry-After": "5" },
          });
        }
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: '{"ok":true}',
        });
      },
      {
        maxRateLimitRetries: 2,
        sleep: async (ms) => {
          delays.push(ms);
        },
      }
    );

    const result = await fetchApi<{ ok: boolean }>("/test");

    assert.equal(callCount, 2);
    assert.deepEqual(delays, [5000]);
    assert.deepEqual(result, { ok: true });
  });

  it("evaluates shouldRetryRateLimit strictly against maxRetryDelayMs", () => {
    assert.equal(shouldRetryRateLimit(0), true);
    assert.equal(shouldRetryRateLimit(5), true);
    assert.equal(shouldRetryRateLimit(6), false);
    assert.equal(shouldRetryRateLimit(60), false);
    assert.equal(shouldRetryRateLimit(undefined), false);
  });

  it("retries immediately when Retry-After is zero", async () => {
    let callCount = 0;
    const delays: number[] = [];
    const fetchApi = createFetchApi(
      {},
      async () => {
        callCount++;
        if (callCount === 1) {
          return mockResponse({
            ok: false,
            status: 429,
            statusText: "Too Many Requests",
            body: "",
            headers: { "Retry-After": "0" },
          });
        }
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: '{"reference":"John 3:16"}',
        });
      },
      {
        maxRateLimitRetries: 2,
        sleep: async (ms) => {
          delays.push(ms);
        },
      }
    );

    const result = await fetchApi<{ reference: string }>("/verses/John%203:16");

    assert.equal(callCount, 2);
    assert.deepEqual(delays, [0]);
    assert.deepEqual(result, { reference: "John 3:16" });
  });

  it("stops retrying when a subsequent attempt returns a non-rate-limit error", async () => {
    let callCount = 0;
    const fetchApi = createFetchApi(
      {},
      async () => {
        callCount++;
        if (callCount === 1) {
          return mockResponse({
            ok: false,
            status: 429,
            statusText: "Too Many Requests",
            body: "",
            headers: { "Retry-After": "1" },
          });
        }
        throw new Error("network down");
      },
      {
        maxRateLimitRetries: 2,
        sleep: async () => {},
      }
    );

    const result = await fetchApi("/test");

    assert.equal(callCount, 2);
    assert.deepEqual(result, { error: GENERIC_UNREACHABLE, retryable: true });
  });
});

describe("createFetchApi", () => {
  it("returns a structured error when fetch rejects", async () => {
    const fetchApi = createTestFetchApi(async () => {
      throw new Error("fetch failed");
    });

    const result = await fetchApi("/test");

    assert.deepEqual(result, { error: "Unable to reach Bible API", retryable: true });
  });

  it("returns a friendly rate-limit error with Retry-After seconds", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: false,
        status: 429,
        statusText: "Too Many Requests",
        body: "",
        headers: { "Retry-After": "45" },
      })
    );

    const result = await fetchApi("/test");

    assert.deepEqual(result, {
      error: "Rate limit exceeded. Please try again in 45 seconds.",
      rateLimited: true,
      retryAfterSeconds: 45,
    });
  });

  it("returns a friendly rate-limit error with Retry-After HTTP-date", async () => {
    const retryAt = new Date(Date.now() + 120_000);
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: false,
        status: 429,
        statusText: "Too Many Requests",
        body: "",
        headers: { "Retry-After": retryAt.toUTCString() },
      })
    );

    const result = await fetchApi("/test");

    assert.equal(isApiError(result), true);
    if (isApiError(result)) {
      assert.equal(result.rateLimited, true);
      assert.ok(result.retryAfterSeconds !== undefined);
      assert.ok(result.retryAfterSeconds >= 119 && result.retryAfterSeconds <= 121);
      assert.match(
        result.error,
        /Rate limit exceeded\. Please try again in (119|120|121) seconds\./
      );
    }
  });

  it("returns a fallback rate-limit error without Retry-After", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: false,
        status: 429,
        statusText: "Too Many Requests",
        body: "",
      })
    );

    const result = await fetchApi("/test");

    assert.deepEqual(result, {
      error: "Rate limit exceeded. Please try again later.",
      rateLimited: true,
    });
  });

  it("incorporates JSON API detail on 429 responses", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: false,
        status: 429,
        statusText: "Too Many Requests",
        body: '{"error":"rate limited"}',
        headers: { "Retry-After": "10" },
      })
    );

    const result = await fetchApi("/test");

    assert.deepEqual(result, {
      error:
        "Rate limit exceeded. Please try again in 10 seconds. (rate limited)",
      rateLimited: true,
      retryAfterSeconds: 10,
    });
  });

  it("returns a friendly message for non-JSON 404 responses", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: false,
        status: 404,
        statusText: "Not Found",
        body: "Not Found",
      })
    );

    const result = await fetchApi("/test");

    assert.deepEqual(result, { error: GENERIC_NOT_FOUND });
  });

  it("returns parsed API errors on 2xx responses for backward compatibility", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: true,
        status: 200,
        statusText: "OK",
        body: '{"error":"not found"}',
      })
    );

    const result = await fetchApi("/test");

    assert.equal(isApiError(result), true);
    if (isApiError(result)) {
      assert.equal(result.error, "not found");
    }
  });

  it("returns a structured error for empty 2xx bodies", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: true,
        status: 200,
        statusText: "OK",
        body: "",
      })
    );

    const result = await fetchApi("/test");

    assert.deepEqual(result, {
      error: GENERIC_EMPTY_RESPONSE,
      retryable: true,
    });
  });

  it("returns a structured error for null JSON on 2xx responses", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: true,
        status: 200,
        statusText: "OK",
        body: "null",
      })
    );

    const result = await fetchApi("/test");

    assert.deepEqual(result, {
      error: GENERIC_EMPTY_RESPONSE,
      retryable: true,
    });
  });

  it("returns structured errors for malformed JSON on 2xx responses", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: true,
        status: 200,
        statusText: "OK",
        body: "{invalid",
      })
    );

    const result = await fetchApi("/test");

    assert.deepEqual(result, { error: GENERIC_INVALID_RESPONSE, retryable: true });
    if (isApiError(result)) {
      assert.doesNotMatch(result.error, /\{invalid/);
      assert.doesNotMatch(result.error, /HTTP \d+/);
    }
  });

  it("returns friendly fallback for non-2xx responses with empty bodies", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: false,
        status: 404,
        statusText: "Not Found",
        body: "",
      })
    );

    const result = await fetchApi("/test");

    assert.deepEqual(result, { error: GENERIC_NOT_FOUND });
  });

  it("returns parsed JSON on successful 2xx responses", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: true,
        status: 200,
        statusText: "OK",
        body: '{"reference":"John 3:16","text":"For God so loved the world"}',
      })
    );

    const result = await fetchApi<{ reference: string; text: string }>("/verses/John%203:16");

    assert.deepEqual(result, {
      reference: "John 3:16",
      text: "For God so loved the world",
    });
  });

  it("uses the service binding fetcher when BIBLE_API is configured", async () => {
    let bindingPath = "";
    const fetchApi = createTestFetchApi(
      async () => {
        throw new Error("public fetch should not be used");
      },
      {},
      {
        BIBLE_API: {
          fetch: async (input: RequestInfo | URL) => {
            bindingPath = String(input);
            return mockResponse({
              ok: true,
              status: 200,
              statusText: "OK",
              body: '{"reference":"John 3:16"}',
            });
          },
        } as Fetcher,
      }
    );

    const result = await fetchApi<{ reference: string }>("/verses/John%203:16");

    assert.equal(bindingPath, "https://internal/v1/verses/John%203:16");
    assert.deepEqual(result, { reference: "John 3:16" });
  });

  it("returns a structured error for 2xx bodies with non-string error fields", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: true,
        status: 200,
        statusText: "OK",
        body: '{"error":123}',
      })
    );

    const result = await fetchApi("/test");

    assert.deepEqual(result, { error: GENERIC_INVALID_RESPONSE, retryable: true });
  });

  it("returns friendly errors for malformed JSON on 5xx responses", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        body: "{invalid",
      })
    );

    const result = await fetchApi("/test");

    assert.deepEqual(result, { error: GENERIC_UNAVAILABLE, retryable: true });
    if (isApiError(result)) {
      assert.doesNotMatch(result.error, /\{invalid/);
      assert.doesNotMatch(result.error, /HTTP 500/);
    }
  });

  for (const status of [408, 503]) {
    it(`marks a JSON HTTP ${status} error as retryable without guessing from the message`, async () => {
      const fetchApi = createTestFetchApi(async () =>
        mockResponse({ ok: false, status, statusText: "Unavailable", body: '{"error":"Busy"}' })
      );
      assert.deepEqual(await fetchApi("/test"), { error: "Busy", retryable: true });
    });
  }

  it("returns API-provided JSON error strings on non-2xx responses", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: false,
        status: 404,
        statusText: "Not Found",
        body: '{"error":"Unknown book: XYZ"}',
      })
    );

    const result = await fetchApi("/test");

    assert.deepEqual(result, { error: "Unknown book: XYZ" });
  });

  it("does not leak plaintext bodies on 429 responses", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: false,
        status: 429,
        statusText: "Too Many Requests",
        body: "<html>rate limited</html>",
        headers: { "Retry-After": "15" },
      })
    );

    const result = await fetchApi("/test");

    assert.deepEqual(result, {
      error: "Rate limit exceeded. Please try again in 15 seconds.",
      rateLimited: true,
      retryAfterSeconds: 15,
    });
    if (isApiError(result)) {
      assert.doesNotMatch(result.error, /<html>/);
    }
  });

  it("does not leak malformed JSON bodies on 429 responses", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: false,
        status: 429,
        statusText: "Too Many Requests",
        body: "{not-json",
        headers: { "Retry-After": "5" },
      })
    );

    const result = await fetchApi("/test");

    assert.deepEqual(result, {
      error: "Rate limit exceeded. Please try again in 5 seconds.",
      rateLimited: true,
      retryAfterSeconds: 5,
    });
    if (isApiError(result)) {
      assert.doesNotMatch(result.error, /\{not-json/);
    }
  });

  it("returns a stable message when response.text() fails", async () => {
    const fetchApi = createTestFetchApi(async () =>
      mockResponse({
        ok: true,
        status: 200,
        statusText: "OK",
        body: "",
        textThrows: true,
      })
    );

    const result = await fetchApi("/test");

    assert.deepEqual(result, { error: "Failed to read API response", retryable: true });
  });
});

describe("URL normalization, isolate LRU cache, and lexicon error context", () => {
  it("strips trailing slashes from BIBLE_API_URL", async () => {
    const urls: string[] = [];
    const fetchApi = createTestFetchApi(
      async (input) => {
        urls.push(String(input));
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: '{"ok":true}',
        });
      },
      {},
      { BIBLE_API_URL: "https://api.example.com///" }
    );

    await fetchApi("/verses/John%203:16");
    assert.deepEqual(urls, ["https://api.example.com/v1/verses/John%203:16"]);
  });

  it("caches metadata and immutable content hits per isolate, evicts LRU, and never caches /random or errors", async () => {
    let calls = 0;
    let clock = 1_000;
    let shouldFailLexicon = true;

    const fetchApi = createFetchApi(
      {},
      async (input) => {
        calls++;
        const url = String(input);
        if (url.includes("/lexicon/G99999") && shouldFailLexicon) {
          return mockResponse({
            ok: false,
            status: 404,
            statusText: "Not Found",
            body: '{"error":"not found"}',
          });
        }
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: JSON.stringify({ url, call: calls }),
        });
      },
      {
        maxRateLimitRetries: 0,
        enableCache: true,
        cacheLimits: { metadata: 4, content: 2, search: 2, searchTtlMs: 5_000 },
        now: () => clock,
      }
    );

    // Metadata hit
    const t1 = await fetchApi<{ call: number }>("/translations");
    const t2 = await fetchApi<{ call: number }>("/translations");
    assert.deepEqual(t1, t2);
    assert.equal(calls, 1);

    // Content LRU (max 2): fill A, B; touch A so B is oldest; add C -> B evicted, A stays cached
    await fetchApi("/verses/John%203:16");
    await fetchApi("/verses/Genesis%201:1");
    await fetchApi("/verses/John%203:16"); // cache hit, refreshes A
    assert.equal(calls, 3);
    await fetchApi("/verses/Psalm%2023:1"); // evicts Genesis 1:1
    assert.equal(calls, 4);
    await fetchApi("/verses/John%203:16"); // still cached
    assert.equal(calls, 4);
    await fetchApi("/verses/Genesis%201:1"); // refetched
    assert.equal(calls, 5);

    // Search TTL expiry
    await fetchApi("/search?q=love");
    await fetchApi("/search?q=love"); // hit
    assert.equal(calls, 6);
    clock += 5_001;
    await fetchApi("/search?q=love"); // expired -> refetch
    assert.equal(calls, 7);

    // /random is never cached
    await fetchApi("/random");
    await fetchApi("/random");
    assert.equal(calls, 9);

    // Errors are never cached
    const errRes = await fetchApi("/lexicon/G99999");
    assert.equal(isApiError(errRes), true);
    shouldFailLexicon = false;
    const okRes = await fetchApi<{ call: number }>("/lexicon/G99999");
    assert.equal(isApiError(okRes), false);
    assert.equal(calls, 11);
  });

  it("coalesces concurrent in-flight requests for the same cacheable path", async () => {
    let calls = 0;
    const fetchApi = createFetchApi(
      {},
      async () => {
        calls++;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: '{"deduped":true}',
        });
      },
      { maxRateLimitRetries: 0, enableCache: true }
    );

    const [a, b, c] = await Promise.all([
      fetchApi("/translations"),
      fetchApi("/translations"),
      fetchApi("/translations"),
    ]);
    assert.deepEqual(a, { deduped: true });
    assert.deepEqual(b, { deduped: true });
    assert.deepEqual(c, { deduped: true });
    assert.equal(calls, 1);
  });

  it("contextualizes lexicon not-found and unavailable errors", () => {
    assert.deepEqual(
      formatApiError({ error: GENERIC_NOT_FOUND }, { lexiconId: "G99999" }),
      { error: "Could not find lexicon entry: G99999" }
    );
    assert.deepEqual(
      formatApiError({ error: GENERIC_UNAVAILABLE }, { lexiconId: "G25" }),
      { error: `Unable to look up lexicon entry "G25". ${GENERIC_UNAVAILABLE}` }
    );
  });
});
it("coalesces cross references in the bounded content cache", async () => {
  let calls = 0;
  const api = createFetchApi({}, async () => mockResponse({
    ok: true, status: 200, statusText: "OK", body: JSON.stringify({ call: ++calls })
  }), { enableCache: true, cacheLimits: { content: 1 } });
  const path = "/cross-references/Jude%205";
  await Promise.all([api(path), api(path)]);
  await api(path);
  assert.equal(calls, 1);
  await api("/verses/Jude%205");
  await api(path);
  assert.equal(calls, 3);
});

describe("createFetchApi client IP forwarding and upstream timeout", () => {
  it("forwards X-Lucet-Client-IP to BIBLE_API service binding when clientIp is configured", async () => {
    const receivedHeaders: Array<string | null> = [];
    const fetchApi = createTestFetchApi(
      async () => {
        throw new Error("public fetch should not be used");
      },
      { clientIp: "198.51.100.1" },
      {
        BIBLE_API: {
          fetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
            receivedHeaders.push(new Headers(init?.headers).get("x-lucet-client-ip"));
            return mockResponse({
              ok: true,
              status: 200,
              statusText: "OK",
              body: '{"ok":true}',
            });
          },
        } as Fetcher,
      }
    );

    await fetchApi("/random");
    await fetchApi("/random", { clientIp: "203.0.113.9" });

    assert.deepEqual(receivedHeaders, ["198.51.100.1", "203.0.113.9"]);
  });

  it("omits X-Lucet-Client-IP when clientIp is absent or whitespace-only", async () => {
    let sawHeader = false;
    const fetchApi = createTestFetchApi(
      async (_input, init) => {
        sawHeader = new Headers(init?.headers).has("x-lucet-client-ip");
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: '{"ok":true}',
        });
      },
      { clientIp: "   " }
    );

    await fetchApi("/random");
    assert.equal(sawHeader, false);
  });

  it("attaches a bounded AbortSignal by default and combines caller-supplied signals with the request timeout", async () => {
    const capturedSignals: Array<AbortSignal | null | undefined> = [];
    const fetchApi = createTestFetchApi(async (_input, init) => {
      capturedSignals.push(init?.signal);
      return mockResponse({
        ok: true,
        status: 200,
        statusText: "OK",
        body: '{"ok":true}',
      });
    });

    await fetchApi("/random");
    const controller = new AbortController();
    await fetchApi("/random", { signal: controller.signal });

    assert.ok(capturedSignals[0] instanceof AbortSignal);
    assert.ok(capturedSignals[1] instanceof AbortSignal);
    assert.equal(capturedSignals[1]?.aborted, false);
    controller.abort();
    assert.equal(capturedSignals[1]?.aborted, true);
  });

  it("enforces the timeout deadline even when a caller supplies an un-aborted AbortSignal", async () => {
    const controller = new AbortController();
    const fetchApi = createTestFetchApi(
      async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const sig = init?.signal;
          if (!sig) {
            reject(new Error("expected AbortSignal"));
            return;
          }
          if (sig.aborted) {
            reject(sig.reason);
            return;
          }
          // Keep the event loop active like a real pending socket (AbortSignal.timeout is unref'd in Node).
          const pendingSocket = setTimeout(() => {}, 5_000);
          sig.addEventListener(
            "abort",
            () => {
              clearTimeout(pendingSocket);
              reject(sig.reason);
            },
            { once: true }
          );
        }),
      { timeoutMs: 25, totalTimeoutMs: 50 }
    );

    const result = await fetchApi("/random", { signal: controller.signal });
    assert.equal(controller.signal.aborted, false);
    assert.deepEqual(result, { error: GENERIC_TIMEOUT, retryable: true });
  });

  it("returns GENERIC_TIMEOUT when the upstream fetch aborts with TimeoutError", async () => {
    const fetchApi = createTestFetchApi(async () => {
      const err = new DOMException("The operation was aborted due to timeout", "TimeoutError");
      throw err;
    });

    const result = await fetchApi("/random");
    assert.deepEqual(result, { error: GENERIC_TIMEOUT, retryable: true });
  });
});

describe("normalizeLexiconId and getLexiconOccurrences", () => {
  const sampleOccurrences: LexiconOccurrencesResponse = {
    entry: {
      strong: "G25",
      lemma: "ἀγαπάω",
      language: "grc",
      transliteration: "agapaō",
      gloss: "to love",
    },
    source: "sblgnt",
    translation: "bsb",
    totalVerses: 135,
    totalOccurrences: 143,
    highFrequency: false,
    bookFilter: null,
    filteredVerses: 135,
    limit: 20,
    offset: 0,
    books: [
      { bookId: "JHN", bookName: "John", verseCount: 28, occurrenceCount: 37 },
    ],
    occurrences: [
      {
        bookId: "JHN",
        bookName: "John",
        chapter: 3,
        verse: 16,
        sourceChapter: 3,
        sourceVerse: 16,
        text: "For God so loved the world that He gave His one and only Son.",
        gloss: "loved",
        matchCount: 1,
      },
    ],
    attribution: "STEPBible TAGNT (CC BY 4.0) · SBLGNT (CC BY 4.0)",
  };

  it("normalizes valid Strong's IDs and rejects invalid inputs", () => {
    assert.equal(normalizeLexiconId("G25"), "G25");
    assert.equal(normalizeLexiconId(" g0025 "), "G25");
    assert.equal(normalizeLexiconId("h07225"), "H7225");
    assert.equal(normalizeLexiconId("h1254a"), "H1254A");
    assert.equal(normalizeLexiconId("h1254f"), "H1254F");
    assert.equal(normalizeLexiconId("h1254g"), undefined);
    assert.equal(normalizeLexiconId("h1254z"), undefined);
    assert.equal(normalizeLexiconId(""), undefined);
    assert.equal(normalizeLexiconId("   "), undefined);
    assert.equal(normalizeLexiconId("G0"), undefined);
    assert.equal(normalizeLexiconId("H0000"), undefined);
    assert.equal(normalizeLexiconId("X123"), undefined);
    assert.equal(normalizeLexiconId("G25A"), undefined);
    assert.equal(normalizeLexiconId("not-an-id"), undefined);
  });

  it("builds canonical occurrence paths and classifies them into the content cache bucket", () => {
    assert.equal(
      buildLexiconOccurrencesPath("g0025"),
      "/lexicon/G25/occurrences"
    );
    const fullPath = buildLexiconOccurrencesPath(" h07225 ", {
      translation: " WEB ",
      source: "wlc",
      book: " Genesis ",
      limit: 20,
      offset: 40,
    });
    assert.equal(
      fullPath,
      "/lexicon/H7225/occurrences?translation=web&source=wlc&book=Genesis&limit=20&offset=40"
    );
    assert.equal(classifyCacheBucket(fullPath), "content");
  });

  it("forwards query params and X-Lucet-Client-IP via getLexiconOccurrences", async () => {
    const captured: Array<{ url: string; clientIp: string | null }> = [];
    const fetchApi = createTestFetchApi(
      async (input, init) => {
        captured.push({
          url: String(input),
          clientIp: new Headers(init?.headers).get("x-lucet-client-ip"),
        });
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: JSON.stringify(sampleOccurrences),
        });
      },
      {},
      { BIBLE_API_URL: "https://api.example.com" }
    );

    const result = await getLexiconOccurrences(
      fetchApi,
      "g25",
      { translation: "bsb", source: "sblgnt", book: "John", limit: 20, offset: 0 },
      "198.51.100.77"
    );

    assert.deepEqual(result, sampleOccurrences);
    assert.deepEqual(captured, [
      {
        url: "https://api.example.com/v1/lexicon/G25/occurrences?translation=bsb&source=sblgnt&book=John&limit=20&offset=0",
        clientIp: "198.51.100.77",
      },
    ]);
  });

  it("caches and coalesces concurrent getLexiconOccurrences calls in the content LRU bucket", async () => {
    let calls = 0;
    const fetchApi = createFetchApi(
      {},
      async () => {
        calls++;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: JSON.stringify(sampleOccurrences),
        });
      },
      { maxRateLimitRetries: 0, enableCache: true, cacheLimits: { content: 2 } }
    );

    const [a, b] = await Promise.all([
      getLexiconOccurrences(fetchApi, "G25", { translation: "bsb", limit: 20 }),
      getLexiconOccurrences(fetchApi, "g0025", { translation: "BSB", limit: 20 }),
    ]);
    const c = await getLexiconOccurrences(fetchApi, "G25", { translation: "bsb", limit: 20 });

    assert.deepEqual(a, sampleOccurrences);
    assert.deepEqual(b, sampleOccurrences);
    assert.deepEqual(c, sampleOccurrences);
    assert.equal(calls, 1);
  });

  it("returns structured API errors on 404 and 429 from getLexiconOccurrences", async () => {
    const notFoundApi = createTestFetchApi(async () =>
      mockResponse({
        ok: false,
        status: 404,
        statusText: "Not Found",
        body: '{"error":"Lexicon entry not found: G99999"}',
      })
    );
    const notFound = await getLexiconOccurrences(notFoundApi, "G99999");
    assert.deepEqual(notFound, { error: "Lexicon entry not found: G99999" });

    const rateLimitedApi = createTestFetchApi(async () =>
      mockResponse({
        ok: false,
        status: 429,
        statusText: "Too Many Requests",
        body: "",
        headers: { "Retry-After": "30" },
      })
    );
    const rateLimited = await getLexiconOccurrences(rateLimitedApi, "G25");
    assert.deepEqual(rateLimited, {
      error: "Rate limit exceeded. Please try again in 30 seconds.",
      rateLimited: true,
      retryAfterSeconds: 30,
    });
  });
});

describe("buildCrossReferencesPath and getCrossReferences", () => {
  it("builds query paths with automatic fallback=bsb for single-testament editions", () => {
    assert.equal(
      buildCrossReferencesPath("John 3:16"),
      "/cross-references/John%203%3A16"
    );
    assert.equal(
      buildCrossReferencesPath("John 3:16", { translation: "WEB", limit: 10, offset: 0 }),
      "/cross-references/John%203%3A16?translation=web&limit=10"
    );
    assert.equal(
      buildCrossReferencesPath("John 3:16", { translation: "bsb", limit: 5, offset: 15 }),
      "/cross-references/John%203%3A16?translation=bsb&limit=5&offset=15"
    );
    for (const edition of ["wlc", "sblgnt", "tcgnt", "brenton", "lxx", " WLC ", "SBLGNT", "BRENTON"]) {
      const normalized = edition.trim().toLowerCase();
      const targetSuffix = normalized === "wlc" ? "&target_versification=wlc" : "";
      assert.equal(
        buildCrossReferencesPath("Psalm 51:1", { translation: edition }),
        `/cross-references/Psalm%2051%3A1?translation=${normalized}&fallback=bsb${targetSuffix}`
      );
    }
    assert.equal(
      buildCrossReferencesPath("Psalm 51:3", {
        translation: "wlc",
        limit: 10,
        offset: 20,
        refVersification: "wlc",
      }),
      "/cross-references/Psalm%2051%3A3?translation=wlc&fallback=bsb&target_versification=wlc&limit=10&offset=20&ref_versification=wlc"
    );
    assert.equal(
      buildCrossReferencesPath("Psalm 51:1", {
        translation: "wlc",
        refVersification: "english",
      }),
      "/cross-references/Psalm%2051%3A1?translation=wlc&fallback=bsb&target_versification=wlc"
    );
  });

  it("fetches cross-references via getCrossReferences and forwards clientIp", async () => {
    const sampleResponse: CrossReferencesResponse = {
      reference: "John 3:16",
      translation: "sblgnt",
      limit: 5,
      offset: 5,
      has_more: true,
      references: [
        {
          reference: "Genesis 22:2",
          text: "Take your son...",
          text_translation: "bsb",
          preview_truncated: false,
        },
      ],
    };
    const captured: Array<{ url: string; clientIp: string | null }> = [];
    const fetchApi = createTestFetchApi(
      async (input, init) => {
        captured.push({
          url: String(input),
          clientIp: new Headers(init?.headers).get("x-lucet-client-ip"),
        });
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: JSON.stringify(sampleResponse),
        });
      },
      {},
      { BIBLE_API_URL: "https://api.example.com" }
    );

    const result = await getCrossReferences(
      fetchApi,
      "John 3:16",
      { translation: "sblgnt", limit: 5, offset: 5 },
      "203.0.113.10"
    );

    assert.deepEqual(result, sampleResponse);
    assert.deepEqual(captured, [
      {
        url: "https://api.example.com/v1/cross-references/John%203%3A16?translation=sblgnt&fallback=bsb&limit=5&offset=5",
        clientIp: "203.0.113.10",
      },
    ]);
  });
});

describe("Phase 1 M1: Cache-Control respect, bounded TTLs, byte-size eviction, and cache key canonicalization", () => {
  it("parses Cache-Control directives cleanly", () => {
    assert.deepEqual(parseCacheControl(null), {
      noStore: false,
      noCache: false,
      private: false,
    });
    assert.deepEqual(parseCacheControl("no-store"), {
      noStore: true,
      noCache: false,
      private: false,
    });
    assert.deepEqual(parseCacheControl("private, No-Store, max-age=60"), {
      noStore: true,
      noCache: false,
      private: true,
      maxAgeMs: 60_000,
    });
    assert.deepEqual(parseCacheControl("no-cache"), {
      noStore: false,
      noCache: true,
      private: false,
    });
    assert.deepEqual(parseCacheControl("private, max-age=3600"), {
      noStore: false,
      noCache: false,
      private: true,
      maxAgeMs: 3_600_000,
    });
    assert.deepEqual(parseCacheControl('public, max-age="120"'), {
      noStore: false,
      noCache: false,
      private: false,
      maxAgeMs: 120_000,
    });
    assert.deepEqual(parseCacheControl("public, max-age=0"), {
      noStore: false,
      noCache: false,
      private: false,
      maxAgeMs: 0,
    });
  });

  it("never caches responses with Cache-Control: no-store, no-cache, private, or max-age=0", async () => {
    let calls = 0;
    const responses = [
      { headers: { "Cache-Control": "no-store" }, body: '{"occurrences":[],"totalVerses":0}' },
      { headers: { "Cache-Control": "public, max-age=3600" }, body: '{"occurrences":[1],"totalVerses":1}' },
    ];
    const fetchApi = createFetchApi(
      {},
      async () => {
        const next = responses[Math.min(calls, responses.length - 1)];
        calls++;
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: next.body,
          headers: next.headers,
        });
      },
      { maxRateLimitRetries: 0, enableCache: true }
    );

    // First response has Cache-Control: no-store (e.g., empty concordance response) -> must NOT cache
    const first = await fetchApi<{ totalVerses: number }>("/lexicon/G25/occurrences?translation=bsb");
    assert.deepEqual(first, { occurrences: [], totalVerses: 0 });
    assert.equal(calls, 1);

    // Second request refetches and gets the populated cacheable response
    const second = await fetchApi<{ totalVerses: number }>("/lexicon/G25/occurrences?translation=bsb");
    assert.deepEqual(second, { occurrences: [1], totalVerses: 1 });
    assert.equal(calls, 2);

    // Third request hits cache now that upstream sent max-age=3600
    const third = await fetchApi<{ totalVerses: number }>("/lexicon/G25/occurrences?translation=bsb");
    assert.deepEqual(third, { occurrences: [1], totalVerses: 1 });
    assert.equal(calls, 2);

    // Also verify no-cache, private, and max-age=0 are never cached
    let nonCacheCalls = 0;
    const noCacheApi = createFetchApi(
      {},
      async (input) => {
        nonCacheCalls++;
        const url = String(input);
        const cc = url.includes("no-cache-case")
          ? "no-cache"
          : url.includes("private-case")
            ? "private, max-age=3600"
            : "public, max-age=0";
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: JSON.stringify({ call: nonCacheCalls }),
          headers: { "Cache-Control": cc },
        });
      },
      { maxRateLimitRetries: 0, enableCache: true }
    );

    await noCacheApi("/verses/no-cache-case");
    await noCacheApi("/verses/no-cache-case");
    await noCacheApi("/verses/private-case");
    await noCacheApi("/verses/private-case");
    await noCacheApi("/verses/zero-max-age");
    await noCacheApi("/verses/zero-max-age");
    assert.equal(nonCacheCalls, 6);
  });

  it("enforces bounded default TTLs and caps upstream max-age on metadata and content buckets", async () => {
    let calls = 0;
    let clock = 10_000;
    const fetchApi = createFetchApi(
      {},
      async (input) => {
        calls++;
        const url = String(input);
        const headers: Record<string, string> = {};
        if (url.includes("short-ttl")) {
          headers["Cache-Control"] = "public, max-age=60";
        } else if (url.includes("huge-ttl")) {
          headers["Cache-Control"] = "public, max-age=86400";
        }
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: JSON.stringify({ call: calls }),
          headers,
        });
      },
      { maxRateLimitRetries: 0, enableCache: true, now: () => clock }
    );

    // Metadata default TTL (10m) when max-age absent
    await fetchApi("/translations");
    clock += DEFAULT_METADATA_CACHE_TTL_MS - 1;
    await fetchApi("/translations");
    assert.equal(calls, 1);
    clock += 1;
    await fetchApi("/translations");
    assert.equal(calls, 2);

    // Content default TTL (30m) when max-age absent
    await fetchApi("/verses/John%203:16");
    clock += DEFAULT_CONTENT_CACHE_TTL_MS - 1;
    await fetchApi("/verses/John%203:16");
    assert.equal(calls, 3);
    clock += 1;
    await fetchApi("/verses/John%203:16");
    assert.equal(calls, 4);

    // Upstream max-age=60 respected when smaller than bucket cap
    await fetchApi("/verses/short-ttl");
    clock += 59_999;
    await fetchApi("/verses/short-ttl");
    assert.equal(calls, 5);
    clock += 1;
    await fetchApi("/verses/short-ttl");
    assert.equal(calls, 6);

    // Upstream max-age=86400 capped at bucket max TTL (15m metadata, 60m content)
    await fetchApi("/books?q=huge-ttl");
    clock += DEFAULT_METADATA_CACHE_MAX_TTL_MS - 1;
    await fetchApi("/books?q=huge-ttl");
    assert.equal(calls, 7);
    clock += 1;
    await fetchApi("/books?q=huge-ttl");
    assert.equal(calls, 8);

    await fetchApi("/verses/huge-ttl");
    clock += DEFAULT_CONTENT_CACHE_MAX_TTL_MS - 1;
    await fetchApi("/verses/huge-ttl");
    assert.equal(calls, 9);
    clock += 1;
    await fetchApi("/verses/huge-ttl");
    assert.equal(calls, 10);
  });

  it("evicts LRU entries on byte-size overflow and skips single entries larger than maxBytes", async () => {
    let calls = 0;
    const fetchApi = createFetchApi(
      {},
      async (input) => {
        calls++;
        const url = String(input);
        const size = url.includes("oversized") ? 400 : 100;
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: JSON.stringify({ pad: "x".repeat(size), call: calls }),
        });
      },
      {
        maxRateLimitRetries: 0,
        enableCache: true,
        cacheLimits: { content: 100, contentMaxBytes: 650 },
      }
    );

    // Each normal entry is ~key(~60B) + body(~240B) = ~300B, so 2 fit in 650B, 3rd evicts LRU
    await fetchApi("/verses/A");
    await fetchApi("/verses/B");
    await fetchApi("/verses/A"); // hit -> refreshes A so B is LRU
    assert.equal(calls, 2);

    await fetchApi("/verses/C"); // exceeds 650B -> evicts B
    assert.equal(calls, 3);
    await fetchApi("/verses/A"); // still cached
    assert.equal(calls, 3);
    await fetchApi("/verses/B"); // was evicted -> refetch (evicts C)
    assert.equal(calls, 4);

    // Oversized single item (~840B > 650B) is skipped and never cached, without evicting A/B
    await fetchApi("/verses/oversized");
    await fetchApi("/verses/oversized");
    assert.equal(calls, 6);
    await fetchApi("/verses/B"); // still cached
    assert.equal(calls, 6);
  });

  it("canonicalizes cache keys only for upstream-equivalent params and keeps invalid inputs distinct", async () => {
    assert.equal(
      canonicalizeCacheKey("/verses/John%203:16"),
      "/verses/John%203%3A16?translation=web"
    );
    assert.equal(
      canonicalizeCacheKey("/verses/John%203%3A16?segments=true&translation=WEB"),
      canonicalizeCacheKey("/verses/John%203:16?translation=web&segments=1")
    );
    assert.equal(
      canonicalizeCacheKey("/chapters/Genesis/1?words=true&translation=KJV"),
      canonicalizeCacheKey("/chapters/Genesis/1?translation=kjv&words=1")
    );
    assert.equal(
      canonicalizeCacheKey("/verses/Genesis%201:1?footnotes=true&translation=BSB"),
      canonicalizeCacheKey("/verses/Genesis%201%3A1?translation=bsb&footnotes=1")
    );
    assert.equal(
      canonicalizeCacheKey("/chapters/Genesis/1?footnotes=yes&words=true&translation=BSB"),
      canonicalizeCacheKey("/chapters/Genesis/1?translation=bsb&words=1&footnotes=1")
    );
    assert.notEqual(
      canonicalizeCacheKey("/verses/Genesis%201:1?translation=bsb&footnotes=1"),
      canonicalizeCacheKey("/verses/Genesis%201:1?translation=bsb")
    );
    assert.notEqual(
      canonicalizeCacheKey("/verses/Genesis%201:1?translation=bsb&footnotes=0"),
      canonicalizeCacheKey("/verses/Genesis%201:1?translation=bsb")
    );
    assert.notEqual(
      canonicalizeCacheKey("/verses/Genesis%201:1?translation=bsb&footnotes=0"),
      canonicalizeCacheKey("/verses/Genesis%201:1?translation=bsb&footnotes=1")
    );
    assert.notEqual(
      canonicalizeCacheKey("/verses/Genesis%201:1?translation=bsb&footnotes="),
      canonicalizeCacheKey("/verses/Genesis%201:1?translation=bsb")
    );
    assert.notEqual(
      canonicalizeCacheKey("/chapters/Genesis/1?translation=bsb&footnotes=false"),
      canonicalizeCacheKey("/chapters/Genesis/1?translation=bsb")
    );
    assert.notEqual(
      canonicalizeCacheKey("/chapters/Genesis/1?translation=bsb&footnotes=maybe"),
      canonicalizeCacheKey("/chapters/Genesis/1?translation=bsb&footnotes=1")
    );
    assert.equal(
      canonicalizeCacheKey("/search?translation=WEB&q=love&offset=0"),
      canonicalizeCacheKey("/search?q=love")
    );
    assert.equal(
      canonicalizeCacheKey("/lexicon/g0025"),
      canonicalizeCacheKey("/lexicon/G25")
    );
    assert.equal(
      canonicalizeCacheKey("/lexicon?ids=H07225,g0025"),
      canonicalizeCacheKey("/lexicon?ids=G25,H7225")
    );
    assert.equal(
      canonicalizeCacheKey("/cross-references/John%203:16?offset=0&ref_versification=english"),
      canonicalizeCacheKey("/cross-references/John%203%3A16?translation=web")
    );

    // Batch comparison (?translations=...) canonicalizes case/whitespace, preserves order,
    // does not inject a default translation=web param, and keeps invalid params distinct
    assert.equal(
      canonicalizeCacheKey("/verses/John%203:16?translations=WEB, BSB"),
      "/verses/John%203%3A16?translations=web%2Cbsb"
    );
    assert.equal(
      canonicalizeCacheKey("/verses/John%203%3A16?translations=BSB,web,bsb"),
      canonicalizeCacheKey("/verses/John%203:16?translations=bsb,web")
    );
    assert.notEqual(
      canonicalizeCacheKey("/verses/John%203:16?translations=web,bsb"),
      canonicalizeCacheKey("/verses/John%203:16?translations=bsb,web")
    );
    assert.notEqual(
      canonicalizeCacheKey("/verses/John%203:16?translations=web,,bsb"),
      canonicalizeCacheKey("/verses/John%203:16?translations=web,bsb")
    );
    assert.notEqual(
      canonicalizeCacheKey("/verses/John%203:16?translations="),
      canonicalizeCacheKey("/verses/John%203:16")
    );
    assert.doesNotMatch(
      canonicalizeCacheKey("/verses/John%203:16?translations=bsb,web"),
      /translation=web/
    );

    // Invalid params rejected by upstream must NOT collide with valid omitted-param keys
    assert.notEqual(
      canonicalizeCacheKey("/verses/John%203:16?translation="),
      canonicalizeCacheKey("/verses/John%203:16")
    );
    assert.notEqual(
      canonicalizeCacheKey("/books?testament=ALL"),
      canonicalizeCacheKey("/books")
    );
    assert.notEqual(
      canonicalizeCacheKey("/chapters/Genesis/1?words=false"),
      canonicalizeCacheKey("/chapters/Genesis/1")
    );
    assert.notEqual(
      canonicalizeCacheKey("/verses/John%203:16?segments=0"),
      canonicalizeCacheKey("/verses/John%203:16")
    );

    const requestedUrls: string[] = [];
    const fetchApi = createFetchApi(
      {},
      async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (
          url.includes("translation=&") ||
          url.endsWith("translation=") ||
          url.includes("testament=ALL") ||
          url.includes("segments=0") ||
          url.includes("footnotes=0")
        ) {
          return mockResponse({
            ok: false,
            status: 400,
            statusText: "Bad Request",
            body: '{"error":"Invalid parameter"}',
          });
        }
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: '{"reference":"John 3:16"}',
        });
      },
      { maxRateLimitRetries: 0, enableCache: true }
    );

    await fetchApi("/verses/John%203:16?segments=true&translation=WEB");
    await fetchApi("/verses/John%203%3A16?translation=web&segments=1");
    assert.equal(requestedUrls.length, 1);
    assert.equal(
      requestedUrls[0],
      "http://localhost:8787/v1/verses/John%203:16?segments=true&translation=WEB"
    );

    // Invalid inputs must NOT hit cache or poison valid concurrent requests
    const [badTranslation, goodVerse] = await Promise.all([
      fetchApi("/verses/Genesis%201:1?translation="),
      fetchApi("/verses/Genesis%201:1"),
    ]);
    assert.deepEqual(badTranslation, { error: "Invalid parameter" });
    assert.equal(
      isApiError(badTranslation) ? getApiErrorHttpStatus(badTranslation) : undefined,
      400
    );
    assert.deepEqual(goodVerse, { reference: "John 3:16" });

    // footnotes=1 and footnotes=0 stay strictly separated from omitted footnotes
    const beforeFootnotes = requestedUrls.length;
    const [fnOn, fnBad] = await Promise.all([
      fetchApi("/verses/Genesis%201:1?footnotes=1"),
      fetchApi("/verses/Genesis%201:1?footnotes=0"),
    ]);
    assert.deepEqual(fnOn, { reference: "John 3:16" });
    assert.deepEqual(fnBad, { error: "Invalid parameter" });
    assert.equal(requestedUrls.length, beforeFootnotes + 2);
    // Subsequent footnotes=true hits the cached footnotes=1 entry
    await fetchApi("/verses/Genesis%201%3A1?footnotes=true&translation=WEB");
    assert.equal(requestedUrls.length, beforeFootnotes + 2);

    const [badBooks, goodBooks] = await Promise.all([
      fetchApi("/books?testament=ALL"),
      fetchApi("/books"),
    ]);
    assert.deepEqual(badBooks, { error: "Invalid parameter" });
    assert.deepEqual(goodBooks, { reference: "John 3:16" });
  });
});

describe("Phase 1 M6: Total retry deadline and caller AbortError handling", () => {
  it("enforces totalTimeoutMs across retry attempts and stops sleeping when remaining budget is exhausted", async () => {
    let clock = 0;
    let calls = 0;
    const delays: number[] = [];

    const fetchApi = createFetchApi(
      {},
      async () => {
        calls++;
        // Each upstream call takes 3500ms of our 6000ms total budget
        clock += 3_500;
        return mockResponse({
          ok: false,
          status: 429,
          statusText: "Too Many Requests",
          body: "",
          headers: { "Retry-After": "2" },
        });
      },
      {
        maxRateLimitRetries: 2,
        totalTimeoutMs: 6_000,
        now: () => clock,
        sleep: async (ms) => {
          delays.push(ms);
          clock += ms;
        },
      }
    );

    const result = await fetchApi("/test");

    // Attempt 0: clock=3500, remaining=2500 > delay=2000 -> sleeps 2000 (clock=5500)
    // Attempt 1: clock=9000, remaining=-3000 <= delay=2000 -> stops without sleeping or attempt 2
    assert.equal(calls, 2);
    assert.deepEqual(delays, [2000]);
    assert.deepEqual(result, {
      error: "Rate limit exceeded. Please try again in 2 seconds.",
      rateLimited: true,
      retryAfterSeconds: 2,
    });
  });

  it("does not retry caller-aborted requests and returns GENERIC_ABORTED instead of GENERIC_UNREACHABLE", async () => {
    // 1. Pre-aborted signal never invokes fetch
    let preAbortedCalls = 0;
    const preAbortedApi = createFetchApi(
      {},
      async () => {
        preAbortedCalls++;
        return mockResponse({ ok: true, status: 200, statusText: "OK", body: '{"ok":true}' });
      },
      { maxRateLimitRetries: 2, enableCache: false }
    );
    const preController = new AbortController();
    preController.abort();
    const preResult = await preAbortedApi("/random", { signal: preController.signal });
    assert.equal(preAbortedCalls, 0);
    assert.deepEqual(preResult, { error: GENERIC_ABORTED, aborted: true });

    // 2. AbortError during fetch returns GENERIC_ABORTED (not GENERIC_UNREACHABLE, not retryable)
    let midFetchCalls = 0;
    const midController = new AbortController();
    const midFetchApi = createFetchApi(
      {},
      async (_input, init) => {
        midFetchCalls++;
        assert.ok(init?.signal instanceof AbortSignal);
        midController.abort();
        assert.equal(init?.signal?.aborted, true);
        throw new DOMException("Aborted", "AbortError");
      },
      { maxRateLimitRetries: 2, enableCache: false }
    );
    const midResult = await midFetchApi("/random", { signal: midController.signal });
    assert.equal(midFetchCalls, 1);
    assert.deepEqual(midResult, { error: GENERIC_ABORTED, aborted: true });

    // 3. Aborting during a 429 retry sleep cancels immediately without making another attempt
    let sleepAbortCalls = 0;
    const sleepController = new AbortController();
    const sleepAbortApi = createFetchApi(
      {},
      async () => {
        sleepAbortCalls++;
        return mockResponse({
          ok: false,
          status: 429,
          statusText: "Too Many Requests",
          body: "",
          headers: { "Retry-After": "5" },
        });
      },
      {
        maxRateLimitRetries: 2,
        enableCache: false,
        sleep: async () => {
          sleepController.abort();
        },
      }
    );
    const sleepAbortResult = await sleepAbortApi("/random", { signal: sleepController.signal });
    assert.equal(sleepAbortCalls, 1);
    assert.deepEqual(sleepAbortResult, { error: GENERIC_ABORTED, aborted: true });
  });

  it("does not propagate one caller's abort to a concurrent coalesced caller", async () => {
    let calls = 0;
    const controllerA = new AbortController();
    const fetchApi = createFetchApi(
      {},
      async (_input, init) => {
        calls++;
        if (calls === 1) {
          await new Promise((resolve) => setTimeout(resolve, 10));
          if (init?.signal?.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
        }
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: '{"reference":"John 3:16"}',
        });
      },
      { maxRateLimitRetries: 0, enableCache: true }
    );

    const pA = fetchApi("/verses/John%203:16", { signal: controllerA.signal });
    const pB = fetchApi("/verses/John%203:16");
    controllerA.abort();

    const [resA, resB] = await Promise.all([pA, pB]);
    assert.deepEqual(resA, { error: GENERIC_ABORTED, aborted: true });
    assert.deepEqual(resB, { reference: "John 3:16" });
    assert.equal(calls, 2);
  });

  it("honors a coalesced follower's own AbortSignal immediately without cancelling the leader", async () => {
    let calls = 0;
    let releaseLeader: (() => void) | undefined;
    const leaderGate = new Promise<void>((resolve) => {
      releaseLeader = resolve;
    });
    const fetchApi = createFetchApi(
      {},
      async () => {
        calls++;
        await leaderGate;
        return mockResponse({
          ok: true,
          status: 200,
          statusText: "OK",
          body: '{"reference":"John 3:16"}',
        });
      },
      { maxRateLimitRetries: 0, enableCache: true }
    );

    const followerController = new AbortController();
    const leaderPromise = fetchApi("/verses/John%203:16");
    const followerPromise = fetchApi("/verses/John%203:16", {
      signal: followerController.signal,
    });

    // Abort only the follower while leader is still in-flight
    followerController.abort();
    const followerResult = await followerPromise;
    assert.deepEqual(followerResult, { error: GENERIC_ABORTED, aborted: true });

    // Leader completes unaffected with only 1 upstream call
    releaseLeader?.();
    const leaderResult = await leaderPromise;
    assert.deepEqual(leaderResult, { reference: "John 3:16" });
    assert.equal(calls, 1);
  });

  it("bounds coalesced follower total latency to totalTimeoutMs across waiting and fallback", async () => {
    // 1. Follower waiting on a hung leader times out at totalTimeoutMs
    let releaseHungLeader: (() => void) | undefined;
    const hungGate = new Promise<void>((resolve) => {
      releaseHungLeader = resolve;
    });
    const hungApi = createFetchApi(
      {},
      async () => {
        await hungGate;
        return mockResponse({ ok: true, status: 200, statusText: "OK", body: '{"ok":true}' });
      },
      { maxRateLimitRetries: 0, enableCache: true, timeoutMs: 500, totalTimeoutMs: 30 }
    );

    const pLeader = hungApi("/verses/Psalm%2023:1");
    const pFollower = hungApi("/verses/Psalm%2023:1");
    const followerRes = await pFollower;
    assert.deepEqual(followerRes, { error: GENERIC_TIMEOUT, retryable: true });
    releaseHungLeader?.();
    await pLeader;

    // 2. Follower fallback after leader's 429 inherits remaining deadline budget (not a fresh totalTimeoutMs)
    let clock = 0;
    let calls = 0;
    let releaseClockLeader: (() => void) | undefined;
    const clockGate = new Promise<void>((resolve) => {
      releaseClockLeader = resolve;
    });
    const fetchApi = createFetchApi(
      {},
      async () => {
        calls++;
        await clockGate;
        // Leader burns the entire 5000ms budget while follower is waiting and returns non-retryable 429
        clock += 5_500;
        return mockResponse({
          ok: false,
          status: 429,
          statusText: "Too Many Requests",
          body: "",
          headers: { "Retry-After": "60" },
        });
      },
      { maxRateLimitRetries: 0, enableCache: true, totalTimeoutMs: 5_000, now: () => clock }
    );

    // Both leader and follower start at clock = 0 (deadline = 5000)
    const pClockLeader = fetchApi("/verses/Romans%208:28");
    const pClockFollower = fetchApi("/verses/Romans%208:28");
    releaseClockLeader?.();

    const [leaderRes, fallbackFollowerRes] = await Promise.all([
      pClockLeader,
      pClockFollower,
    ]);
    assert.equal(isApiError(leaderRes) && leaderRes.rateLimited, true);
    // Follower's budget is already exhausted after waiting on leader, so it must NOT make a 2nd upstream call
    assert.deepEqual(fallbackFollowerRes, { error: GENERIC_TIMEOUT, retryable: true });
    assert.equal(calls, 1);
  });
});
