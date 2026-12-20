import { describe, it } from "node:test";
import assert from "node:assert/strict";
import worker, {
  getClientIp,
  MCP_RATE_LIMIT_PERIOD_SECONDS,
  SERVER_INFO,
  type Env,
} from "./index.ts";
import { MOCK_WEB_VERSE_RESPONSE } from "./test-helpers.ts";

const mockCtx = {
  waitUntil() {},
  passThroughOnException() {},
  props: {},
} as unknown as ExecutionContext;

function createMcpToolCallRequest(
  toolName: string,
  args: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): Request {
  return new Request("https://mcp.lucetbible.com/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...extraHeaders,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: toolName, arguments: args },
    }),
  });
}

describe("getClientIp", () => {
  it("reads only cf-connecting-ip and ignores spoofable forwarding headers", () => {
    const req = new Request("https://mcp.lucetbible.com/mcp", {
      headers: {
        "cf-connecting-ip": " 198.51.100.42 ",
        "x-forwarded-for": "10.0.0.1",
        "x-lucet-client-ip": "10.0.0.2",
      },
    });
    assert.equal(getClientIp(req), "198.51.100.42");

    const spoofOnly = new Request("https://mcp.lucetbible.com/mcp", {
      headers: {
        "x-forwarded-for": "10.0.0.1",
        "x-lucet-client-ip": "10.0.0.2",
      },
    });
    assert.equal(getClientIp(spoofOnly), undefined);
    assert.equal(getClientIp(undefined), undefined);
  });
});

describe("Worker entrypoint routes and security headers", () => {
  it("serves server info JSON at / with X-Content-Type-Options: nosniff", async () => {
    const res = await worker.fetch(
      new Request("https://mcp.lucetbible.com/"),
      {},
      mockCtx
    );

    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Content-Type"), "application/json");
    assert.equal(res.headers.get("Cache-Control"), "public, max-age=3600");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.deepEqual(await res.json(), SERVER_INFO);
  });

  it("serves favicon SVG at /favicon.svg and /favicon.ico with nosniff", async () => {
    for (const path of ["/favicon.svg", "/favicon.ico"]) {
      const res = await worker.fetch(
        new Request(`https://mcp.lucetbible.com${path}`),
        {},
        mockCtx
      );

      assert.equal(res.status, 200);
      assert.equal(res.headers.get("Content-Type"), "image/svg+xml");
      assert.equal(res.headers.get("Cache-Control"), "public, max-age=86400");
      assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
      assert.match(await res.text(), /^<svg /);
    }
  });

  it("returns 301 redirect from /api and /connect to /mcp with nosniff", async () => {
    for (const path of ["/api", "/connect"]) {
      const res = await worker.fetch(
        new Request(`https://mcp.lucetbible.com${path}`),
        {},
        mockCtx
      );

      assert.equal(res.status, 301);
      assert.equal(res.headers.get("Location"), "https://mcp.lucetbible.com/mcp");
      assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    }
  });

  it("returns 404 for unknown routes with X-Content-Type-Options: nosniff", async () => {
    const res = await worker.fetch(
      new Request("https://mcp.lucetbible.com/does-not-exist"),
      {},
      mockCtx
    );

    assert.equal(res.status, 404);
    assert.equal(res.headers.get("Content-Type"), "text/plain");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.match(await res.text(), /Not Found/);
  });
});

describe("Worker /mcp edge rate limiting", () => {
  it("returns 429 JSON with Retry-After, Cache-Control, and nosniff when rate limit is exceeded", async () => {
    const seenKeys: string[] = [];
    const env: Env = {
      MCP_RATE_LIMITER: {
        limit: async ({ key }) => {
          seenKeys.push(key);
          return { success: false };
        },
      },
    };

    const res = await worker.fetch(
      createMcpToolCallRequest(
        "get_random_verse",
        {},
        {
          "cf-connecting-ip": "203.0.113.7",
          "x-forwarded-for": "10.0.0.99",
        }
      ),
      env,
      mockCtx
    );

    assert.equal(res.status, 429);
    assert.equal(res.headers.get("Content-Type"), "application/json");
    assert.equal(
      res.headers.get("Retry-After"),
      String(MCP_RATE_LIMIT_PERIOD_SECONDS)
    );
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.deepEqual(seenKeys, ["203.0.113.7"]);

    const body = (await res.json()) as { error: string; retry_after: number };
    assert.match(body.error, /Rate limit exceeded/);
    assert.equal(body.retry_after, 60);
  });

  it("keys rate limiting on 'unknown' when cf-connecting-ip is absent (ignores X-Forwarded-For)", async () => {
    const seenKeys: string[] = [];
    const env: Env = {
      MCP_RATE_LIMITER: {
        limit: async ({ key }) => {
          seenKeys.push(key);
          return { success: false };
        },
      },
    };

    const res = await worker.fetch(
      createMcpToolCallRequest(
        "get_random_verse",
        {},
        { "x-forwarded-for": "10.0.0.99" }
      ),
      env,
      mockCtx
    );

    assert.equal(res.status, 429);
    assert.deepEqual(seenKeys, ["unknown"]);
  });

  it("fails open when MCP_RATE_LIMITER throws an unexpected error", async () => {
    const env: Env = {
      MCP_RATE_LIMITER: {
        limit: async () => {
          throw new Error("rate limiter unavailable");
        },
      },
      BIBLE_API: {
        fetch: async () =>
          new Response(JSON.stringify(MOCK_WEB_VERSE_RESPONSE), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      } as unknown as Fetcher,
    };

    const res = await worker.fetch(
      createMcpToolCallRequest("get_random_verse", {}, { "cf-connecting-ip": "198.51.100.5" }),
      env,
      mockCtx
    );

    assert.equal(res.status, 200);
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
  });
});

describe("Worker /mcp X-Lucet-Client-IP forwarding to BIBLE_API", () => {
  it("forwards cf-connecting-ip as X-Lucet-Client-IP per request without leaking across clients or trusting spoofed headers", async () => {
    const capturedHeaders: Array<string | null> = [];
    const env: Env = {
      BIBLE_API: {
        fetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
          const headers = new Headers(init?.headers);
          capturedHeaders.push(headers.get("x-lucet-client-ip"));
          return new Response(JSON.stringify(MOCK_WEB_VERSE_RESPONSE), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
      } as unknown as Fetcher,
    };

    // Request 1: verified cf-connecting-ip (with spoofed X-Forwarded-For)
    const res1 = await worker.fetch(
      createMcpToolCallRequest(
        "get_random_verse",
        {},
        {
          "cf-connecting-ip": "198.51.100.10",
          "x-forwarded-for": "10.0.0.1",
        }
      ),
      env,
      mockCtx
    );
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get("X-Content-Type-Options"), "nosniff");
    const body1 = await res1.text();
    assert.match(body1, /John 3:16/);

    // Request 2 on the same env with a different client IP must forward the new IP
    const res2 = await worker.fetch(
      createMcpToolCallRequest(
        "get_random_verse",
        {},
        { "cf-connecting-ip": "203.0.113.20" }
      ),
      env,
      mockCtx
    );
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get("X-Content-Type-Options"), "nosniff");

    // Request 3 on the same env with NO cf-connecting-ip must NOT forward spoofed headers
    const res3 = await worker.fetch(
      createMcpToolCallRequest(
        "get_random_verse",
        {},
        {
          "x-forwarded-for": "10.0.0.2",
          "x-lucet-client-ip": "10.0.0.3",
        }
      ),
      env,
      mockCtx
    );
    assert.equal(res3.status, 200);
    assert.equal(res3.headers.get("X-Content-Type-Options"), "nosniff");

    assert.deepEqual(capturedHeaders, ["198.51.100.10", "203.0.113.20", null]);
  });

  it("forwards cf-connecting-ip as X-Lucet-Client-IP for find_word_occurrences requests", async () => {
    const captured: Array<{ url: string; clientIp: string | null }> = [];
    const env: Env = {
      BIBLE_API: {
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          captured.push({
            url: String(input),
            clientIp: new Headers(init?.headers).get("x-lucet-client-ip"),
          });
          return new Response(
            JSON.stringify({
              entry: {
                strong: "G25",
                lemma: "ἀγαπάω",
                language: "grc",
                transliteration: "agapaō",
                gloss: "to love",
              },
              source: "sblgnt",
              translation: "bsb",
              totalVerses: 1,
              totalOccurrences: 1,
              highFrequency: false,
              bookFilter: null,
              filteredVerses: 1,
              limit: 20,
              offset: 0,
              books: [{ bookId: "JHN", bookName: "John", verseCount: 1, occurrenceCount: 1 }],
              occurrences: [
                {
                  bookId: "JHN",
                  bookName: "John",
                  chapter: 3,
                  verse: 16,
                  sourceChapter: 3,
                  sourceVerse: 16,
                  text: "For God so loved the world.",
                  gloss: "loved",
                  matchCount: 1,
                },
              ],
              attribution: "STEPBible TAGNT",
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          );
        },
      } as unknown as Fetcher,
    };

    const res = await worker.fetch(
      createMcpToolCallRequest(
        "find_word_occurrences",
        { id: "G25", book: "John" },
        {
          "cf-connecting-ip": "198.51.100.88",
          "x-forwarded-for": "10.0.0.5",
        }
      ),
      env,
      mockCtx
    );

    assert.equal(res.status, 200);
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    const body = await res.text();
    assert.match(body, /ἀγαπάω/);
    assert.deepEqual(captured, [
      {
        url: "https://internal/v1/lexicon/G25/occurrences?translation=bsb&book=John&limit=20",
        clientIp: "198.51.100.88",
      },
    ]);
  });
});
