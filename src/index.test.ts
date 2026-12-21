import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as entrypoint from "./index.ts";
import worker, { type Env } from "./index.ts";
import { SERVER_VERSION } from "./mcp-server.ts";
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

describe("Worker entrypoint routes and security headers", () => {
  it("exports only the Worker handler so workerd can start", () => {
    // workerd interprets named runtime exports as additional entrypoints.
    assert.deepEqual(Object.keys(entrypoint), ["default"]);
    assert.equal(typeof worker.fetch, "function");
  });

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
    const info = (await res.json()) as {
      name: string; mcp_endpoint: string; tools: string[]; prompts: string[];
    };
    assert.equal(info.name, "Lucet Bible MCP");
    assert.equal(info.mcp_endpoint, "/mcp");
    assert.equal(info.tools.length, 11);
    assert.ok(info.tools.includes("read_bible"));
    assert.equal(info.prompts.length, 3);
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

  it("serves GET and HEAD /health returning 200 ok and caches the upstream probe briefly per isolate", async () => {
    const requestedUrls: string[] = [];
    const env: Env = {
      BIBLE_API: {
        fetch: async (input: RequestInfo | URL) => {
          requestedUrls.push(String(input));
          return new Response(JSON.stringify({ status: "ok" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
      } as unknown as Fetcher,
    };

    const getRes = await worker.fetch(
      new Request("https://mcp.lucetbible.com/health"),
      env,
      mockCtx
    );
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get("Content-Type"), "application/json");
    assert.equal(getRes.headers.get("Cache-Control"), "no-store");
    assert.equal(getRes.headers.get("X-Content-Type-Options"), "nosniff");
    assert.deepEqual(await getRes.json(), { status: "ok", version: SERVER_VERSION });

    const headRes = await worker.fetch(
      new Request("https://mcp.lucetbible.com/health", { method: "HEAD" }),
      env,
      mockCtx
    );
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get("Cache-Control"), "no-store");
    assert.equal(await headRes.text(), "");
    // Second probe within TTL reuses cached isolate probe state instead of hammering upstream/D1
    assert.deepEqual(requestedUrls, ["https://internal/v1/health"]);
  });

  it("rate-limits /health via MCP_RATE_LIMITER before probing upstream", async () => {
    let upstreamProbes = 0;
    const seenKeys: string[] = [];
    const env: Env = {
      MCP_RATE_LIMITER: {
        limit: async ({ key }) => {
          seenKeys.push(key);
          return { success: false };
        },
      },
      BIBLE_API: {
        fetch: async () => {
          upstreamProbes++;
          return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
        },
      } as unknown as Fetcher,
    };

    const res = await worker.fetch(
      new Request("https://mcp.lucetbible.com/health", {
        headers: { "cf-connecting-ip": "198.51.100.42" },
      }),
      env,
      mockCtx
    );
    assert.equal(res.status, 429);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.deepEqual(seenKeys, ["198.51.100.42"]);
    assert.equal(upstreamProbes, 0);
  });

  it("returns 503 degraded on /health when upstream fails or returns non-2xx, and 405 for POST", async () => {
    const unhealthyEnv: Env = {
      BIBLE_API: {
        fetch: async () => new Response("Service Unavailable", { status: 503 }),
      } as unknown as Fetcher,
    };
    const degradedRes = await worker.fetch(
      new Request("https://mcp.lucetbible.com/health"),
      unhealthyEnv,
      mockCtx
    );
    assert.equal(degradedRes.status, 503);
    assert.equal(degradedRes.headers.get("Cache-Control"), "no-store");
    assert.equal(degradedRes.headers.get("X-Content-Type-Options"), "nosniff");
    assert.deepEqual(await degradedRes.json(), { status: "degraded", version: SERVER_VERSION });

    const throwingEnv: Env = {
      BIBLE_API: {
        fetch: async () => {
          throw new Error("connection refused");
        },
      } as unknown as Fetcher,
    };
    const errorRes = await worker.fetch(
      new Request("https://mcp.lucetbible.com/health"),
      throwingEnv,
      mockCtx
    );
    assert.equal(errorRes.status, 503);
    assert.equal(errorRes.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await errorRes.json(), { status: "degraded", version: SERVER_VERSION });

    const methodNotAllowed = await worker.fetch(
      new Request("https://mcp.lucetbible.com/health", { method: "POST" }),
      unhealthyEnv,
      mockCtx
    );
    assert.equal(methodNotAllowed.status, 405);
    assert.equal(methodNotAllowed.headers.get("Allow"), "GET, HEAD");
    assert.equal(methodNotAllowed.headers.get("Cache-Control"), "no-store");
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

describe("Worker /mcp batch and body limits", () => {
  const toolCall = (id: number) => ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name: "get_verse", arguments: { reference: `John 3:${id}` } },
  });

  function createBatchRequest(body: unknown): Request {
    return new Request("https://mcp.lucetbible.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "cf-connecting-ip": "203.0.113.7",
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  }

  function createCountingEnv(allow: (call: number) => boolean = () => true) {
    const counts = { limiter: 0, upstream: 0 };
    const env: Env = {
      MCP_RATE_LIMITER: {
        limit: async () => ({ success: allow(++counts.limiter) }),
      },
      BIBLE_API: {
        fetch: async () => {
          counts.upstream++;
          return Response.json(MOCK_WEB_VERSE_RESPONSE);
        },
      } as unknown as Fetcher,
    };
    return { env, counts };
  }

  it("charges the limiter once per message in a JSON-RPC batch", async () => {
    const { env, counts } = createCountingEnv();

    const res = await worker.fetch(createBatchRequest([1, 2, 3, 4].map(toolCall)), env, mockCtx);
    await res.text();

    assert.equal(res.status, 200);
    assert.equal(counts.limiter, 4);
    assert.equal(counts.upstream, 4);
  });

  it("returns 429 without calling upstream when a batch exceeds the remaining allowance", async () => {
    const { env, counts } = createCountingEnv((call) => call <= 2);

    const res = await worker.fetch(createBatchRequest([1, 2, 3, 4].map(toolCall)), env, mockCtx);

    assert.equal(res.status, 429);
    assert.equal(res.headers.get("Retry-After"), "60");
    assert.equal(counts.limiter, 3);
    assert.equal(counts.upstream, 0);
  });

  it("rejects batches over the message cap before charging extra batch messages or calling upstream", async () => {
    const { env, counts } = createCountingEnv();
    const batch = Array.from({ length: 11 }, (_, i) => toolCall(i + 1));

    const res = await worker.fetch(createBatchRequest(batch), env, mockCtx);

    assert.equal(res.status, 400);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    const body = (await res.json()) as { error: { code: number; message: string } };
    assert.equal(body.error.code, -32600);
    assert.match(body.error.message, /must not exceed 10 messages/);
    assert.equal(counts.limiter, 1);
    assert.equal(counts.upstream, 0);
  });

  it("rejects oversized bodies with 413", async () => {
    const { env, counts } = createCountingEnv();

    const res = await worker.fetch(createBatchRequest("x".repeat(256 * 1024 + 1)), env, mockCtx);

    assert.equal(res.status, 413);
    assert.equal(counts.upstream, 0);
  });

  it("still serves a single tool call and charges it once", async () => {
    const { env, counts } = createCountingEnv();

    const res = await worker.fetch(createBatchRequest(toolCall(16)), env, mockCtx);
    const text = await res.text();

    assert.equal(res.status, 200);
    assert.match(text, /"result"/);
    assert.equal(counts.limiter, 1);
    assert.equal(counts.upstream, 1);
  });

  it("rejects an over-long reference at input validation without calling upstream", async () => {
    const { env, counts } = createCountingEnv();
    const call = toolCall(1);
    call.params.arguments.reference = "x".repeat(501);

    const res = await worker.fetch(createBatchRequest(call), env, mockCtx);
    const text = await res.text();

    assert.match(text, /Input validation error/);
    assert.equal(counts.upstream, 0);
  });
});

describe("Worker /mcp edge rate limiting", () => {
  it("keys IPv6 clients on their /64", async () => {
    const seenKeys: string[] = [];
    const env: Env = {
      MCP_RATE_LIMITER: {
        limit: async ({ key }) => {
          seenKeys.push(key);
          return { success: false };
        },
      },
    };

    await worker.fetch(
      createMcpToolCallRequest(
        "get_random_verse",
        {},
        { "cf-connecting-ip": "2001:db8:12:34:aaaa:bbbb:cccc:dddd" }
      ),
      env,
      mockCtx
    );

    assert.deepEqual(seenKeys, ["2001:db8:12:34::/64"]);
  });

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
          "cf-connecting-ip": " 203.0.113.7 ",
          "x-forwarded-for": "10.0.0.99",
        }
      ),
      env,
      mockCtx
    );

    assert.equal(res.status, 429);
    assert.equal(res.headers.get("Content-Type"), "application/json");
    assert.equal(res.headers.get("Retry-After"), "60");
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.deepEqual(seenKeys, ["203.0.113.7"]);

    const body = (await res.json()) as { error: string; retry_after: number };
    assert.match(body.error, /Rate limit exceeded/);
    assert.equal(body.retry_after, 60);
  });

  it("keys rate limiting on 'missing-ip:<normalized-ua>' when cf-connecting-ip is absent (ignores X-Forwarded-For)", async () => {
    const seenKeys: string[] = [];
    const env: Env = {
      MCP_RATE_LIMITER: {
        limit: async ({ key }) => {
          seenKeys.push(key);
          return { success: false };
        },
      },
    };

    const resNoUa = await worker.fetch(
      createMcpToolCallRequest(
        "get_random_verse",
        {},
        { "x-forwarded-for": "10.0.0.99", "x-lucet-client-ip": "10.0.0.2" }
      ),
      env,
      mockCtx
    );
    assert.equal(resNoUa.status, 429);

    const resAgentA = await worker.fetch(
      createMcpToolCallRequest(
        "get_random_verse",
        {},
        {
          "user-agent": "  Claude-Desktop/1.2   macOS  ",
          "x-forwarded-for": "10.0.0.99",
        }
      ),
      env,
      mockCtx
    );
    assert.equal(resAgentA.status, 429);

    const longUa = "CustomClient/" + "a".repeat(100);
    const resAgentB = await worker.fetch(
      createMcpToolCallRequest(
        "get_random_verse",
        {},
        { "user-agent": longUa }
      ),
      env,
      mockCtx
    );
    assert.equal(resAgentB.status, 429);

    assert.deepEqual(seenKeys, [
      "missing-ip:unknown",
      "missing-ip:claude-desktop/1.2 macos",
      `missing-ip:${longUa.toLowerCase().slice(0, 64)}`,
    ]);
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

describe("Worker isolate handler cache stabilization", () => {
  it("retains the isolate LRU cache when distinct env wrapper objects share the same BIBLE_API binding", async () => {
    let upstreamCalls = 0;
    const sharedBinding = {
      fetch: async () => {
        upstreamCalls++;
        return new Response(JSON.stringify(MOCK_WEB_VERSE_RESPONSE), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    } as unknown as Fetcher;

    // Pass two distinct env wrapper objects (simulating workerd per-request env wrappers)
    const res1 = await worker.fetch(
      createMcpToolCallRequest("get_verse", { reference: "John 3:16" }),
      { BIBLE_API: sharedBinding },
      mockCtx
    );
    const res2 = await worker.fetch(
      createMcpToolCallRequest("get_verse", { reference: "John 3:16", translation: "WEB" }),
      { BIBLE_API: sharedBinding },
      mockCtx
    );

    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
    assert.equal(upstreamCalls, 1);
  });

  it("isolates handlers across distinct BIBLE_API mock bindings", async () => {
    let callsA = 0;
    let callsB = 0;
    const envA: Env = {
      BIBLE_API: {
        fetch: async () => {
          callsA++;
          return new Response(JSON.stringify(MOCK_WEB_VERSE_RESPONSE), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
      } as unknown as Fetcher,
    };
    const envB: Env = {
      BIBLE_API: {
        fetch: async () => {
          callsB++;
          return new Response(JSON.stringify(MOCK_WEB_VERSE_RESPONSE), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
      } as unknown as Fetcher,
    };

    await worker.fetch(createMcpToolCallRequest("get_verse", { reference: "John 3:16" }), envA, mockCtx);
    await worker.fetch(createMcpToolCallRequest("get_verse", { reference: "John 3:16" }), envB, mockCtx);
    assert.equal(callsA, 1);
    assert.equal(callsB, 1);
  });

  it("isolates handlers and caches across distinct class MockFetcher instances", async () => {
    class MockFetcher {
      calls = 0;
      private readonly text: string;

      constructor(text: string) {
        this.text = text;
      }

      async fetch(): Promise<Response> {
        this.calls++;
        return new Response(
          JSON.stringify({ ...MOCK_WEB_VERSE_RESPONSE, text: this.text }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }
        );
      }
    }

    const fetcherA = new MockFetcher("Response from MockFetcher A");
    const fetcherB = new MockFetcher("Response from MockFetcher B");

    const resA1 = await worker.fetch(
      createMcpToolCallRequest("get_verse", { reference: "John 3:16" }),
      { BIBLE_API: fetcherA as unknown as Fetcher },
      mockCtx
    );
    const resB1 = await worker.fetch(
      createMcpToolCallRequest("get_verse", { reference: "John 3:16" }),
      { BIBLE_API: fetcherB as unknown as Fetcher },
      mockCtx
    );
    // Second call with distinct env wrapper around fetcherA still hits fetcherA's own cache
    const resA2 = await worker.fetch(
      createMcpToolCallRequest("get_verse", { reference: "John 3:16" }),
      { BIBLE_API: fetcherA as unknown as Fetcher },
      mockCtx
    );

    assert.match(await resA1.text(), /Response from MockFetcher A/);
    assert.match(await resB1.text(), /Response from MockFetcher B/);
    assert.match(await resA2.text(), /Response from MockFetcher A/);
    assert.equal(fetcherA.calls, 1);
    assert.equal(fetcherB.calls, 1);
  });

  it("emits zero-PII Analytics Engine data points for MCP tool calls and swallows write errors", async () => {
    const points: AnalyticsEngineDataPoint[] = [];
    const analytics: AnalyticsEngineDataset = {
      writeDataPoint(point) {
        points.push(point ?? {});
      },
    };
    const fetcher = {
      fetch: async () =>
        new Response(JSON.stringify(MOCK_WEB_VERSE_RESPONSE), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    } as unknown as Fetcher;

    const okRes = await worker.fetch(
      createMcpToolCallRequest("get_verse", { reference: "John 3:16" }),
      { BIBLE_API: fetcher, ANALYTICS: analytics },
      mockCtx
    );
    assert.equal(okRes.status, 200);
    await okRes.text();
    assert.equal(points.length, 1);
    assert.deepEqual(points[0]?.blobs, ["mcp_tool", "get_verse", "ok"]);
    assert.deepEqual(points[0]?.indexes, ["mcp_tool"]);
    assert.equal(points[0]?.doubles?.[0], 1);
    assert.equal(typeof points[0]?.doubles?.[1], "number");

    const readRes = await worker.fetch(
      createMcpToolCallRequest("read_bible", { reference: "John 3:16" }),
      { BIBLE_API: fetcher, ANALYTICS: analytics },
      mockCtx
    );
    assert.equal(readRes.status, 200);
    await readRes.text();
    assert.equal(points.length, 2);
    assert.deepEqual(points[1]?.blobs, ["mcp_tool", "read_bible", "ok"]);

    const throwingAnalytics: AnalyticsEngineDataset = {
      writeDataPoint() {
        throw new Error("analytics down");
      },
    };
    const resilientRes = await worker.fetch(
      createMcpToolCallRequest("read_bible", { reference: "John 3:16" }),
      { BIBLE_API: fetcher, ANALYTICS: throwingAnalytics },
      mockCtx
    );
    assert.equal(resilientRes.status, 200);
    assert.match(await resilientRes.text(), /John 3:16/);
  });
});
