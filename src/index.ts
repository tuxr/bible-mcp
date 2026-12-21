import { createMcpHandler, type StatelessMcpHandler } from "agents/mcp/server";
import {
  createFetchApi,
  DEFAULT_BIBLE_API_URL,
  type BibleApiEnv,
  type FetchApi,
} from "./api-client.ts";
import { createServer, SERVER_VERSION } from "./mcp-server.ts";
import { countJsonRpcMessages, rateLimitKeyForIp, readBodyCapped } from "./request-guards.ts";

export interface Env extends BibleApiEnv {
  MCP_RATE_LIMITER?: RateLimit;
  ANALYTICS?: AnalyticsEngineDataset;
}

const MCP_RATE_LIMIT_PERIOD_SECONDS = 60;
const MAX_RATE_LIMIT_UA_LENGTH = 64;
const HEALTH_CHECK_TIMEOUT_MS = 3_000;
const HEALTH_CHECK_CACHE_TTL_MS = 10_000;
const MAX_CACHED_URL_HANDLERS = 8;
/** Tool calls are small JSON documents; anything larger is not a legitimate MCP message. */
const MAX_MCP_BODY_BYTES = 256 * 1024;
/** JSON-RPC batches are accepted for older clients, but each message is charged to the limiter. */
const MAX_MCP_BATCH_MESSAGES = 10;

// =============================================================================
// Favicon SVG - Simple book icon
// =============================================================================
const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="12" fill="#1a1a2e"/>
  <g fill="#e6edf3">
    <!-- Left page -->
    <path d="M12 16c8-4 16-2 20 0v32c-4-2-12-3-20 0V16z" opacity="0.9"/>
    <!-- Right page -->
    <path d="M52 16c-8-4-16-2-20 0v32c4-2 12-3 20 0V16z" opacity="0.7"/>
    <!-- Spine -->
    <rect x="30" y="14" width="4" height="36" rx="1" opacity="0.5"/>
  </g>
</svg>`;

// =============================================================================
// Server Info JSON (pre-serialized once per isolate for GET /)
// =============================================================================
const SERVER_INFO = {
  name: "Lucet Bible MCP",
  version: SERVER_VERSION,
  description:
    "Lucet Bible MCP server for verse lookup, chapter reading, full-text search, translation comparison, and Greek/Hebrew lexicon study",
  website: "https://lucetbible.com",
  documentation: "https://tuxr.github.io/bible-mcp",
  mcp_endpoint: "/mcp",
  tools: [
    "read_bible",
    "get_cross_references",
    "get_verse",
    "get_chapter",
    "compare_translations",
    "search_bible",
    "lookup_lexicon",
    "find_word_occurrences",
    "get_random_verse",
    "list_books",
    "list_translations",
  ],
  prompts: ["daily-verse", "study-passage", "topical-search"],
} as const;

const SERVER_INFO_JSON = JSON.stringify(SERVER_INFO, null, 2);

/**
 * Extract the verified end-user client IP set by Cloudflare's edge.
 * Never trusts spoofable headers such as X-Forwarded-For or incoming X-Lucet-Client-IP.
 */
function getClientIp(request?: Request): string | undefined {
  const ip = request?.headers.get("cf-connecting-ip")?.trim();
  return ip || undefined;
}

/**
 * Derive a rate-limit bucket key for edge-throttled routes (/mcp, /health).
 * Uses verified cf-connecting-ip when present; otherwise falls back to
 * `missing-ip:${ua}` (normalized/truncated User-Agent).
 *
 * Trade-off: On Cloudflare internet traffic, cf-connecting-ip is always set by
 * the edge so this fallback only triggers in local dev, internal service calls,
 * or misconfigured/test environments. Although User-Agent is client-controlled
 * in those contexts, keying by UA avoids collapsing all missing-IP callers into
 * a single global bucket (aligned with bible-api and bible-users).
 */
function getRateLimitKey(request: Request): string {
  const ip = getClientIp(request);
  if (ip) return rateLimitKeyForIp(ip);
  const rawUa = request.headers.get("user-agent")?.trim() ?? "";
  const normalizedUa = rawUa
    .toLowerCase()
    .replace(/\s+/g, " ")
    .slice(0, MAX_RATE_LIMIT_UA_LENGTH)
    .trim();
  return `missing-ip:${normalizedUa || "unknown"}`;
}

/**
 * Charge `units` requests against the caller's bucket. A JSON-RPC batch passes its
 * extra messages here so that N tool calls in one POST cost the same as N POSTs.
 */
async function checkEdgeRateLimit(
  request: Request,
  env: Env,
  units = 1
): Promise<Response | null> {
  const limiter = env.MCP_RATE_LIMITER;
  if (!limiter || request.method === "OPTIONS" || units < 1) {
    return null;
  }
  const key = getRateLimitKey(request);
  try {
    let success = true;
    for (let i = 0; i < units; i++) {
      const outcome = await limiter.limit({ key });
      if (!outcome.success) {
        success = false;
        break;
      }
    }
    if (!success) {
      return new Response(
        JSON.stringify({
          error: "Rate limit exceeded. Please try again later.",
          retry_after: MCP_RATE_LIMIT_PERIOD_SECONDS,
        }),
        {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": String(MCP_RATE_LIMIT_PERIOD_SECONDS),
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Expose-Headers": "Retry-After",
          },
        }
      );
    }
  } catch (err) {
    // Fail open so a transient rate-limiter error does not block legitimate traffic
    console.error("MCP rate limiter error:", err);
  }
  return null;
}

function mcpRequestError(status: number, message: string): Response {
  return new Response(
    JSON.stringify({ jsonrpc: "2.0", error: { code: -32600, message }, id: null }),
    {
      status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      },
    }
  );
}

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// =============================================================================
// Stabilized Stateless MCP Handler cache
// Keys on WeakMap<Fetcher> first so distinct mock/class Fetchers stay isolated,
// with a native workerd Fetcher singleton fallback if workerd constructs fresh
// wrapper instances per request, and a bounded URL Map for BIBLE_API_URL mode.
// =============================================================================
const mcpHandlerByBinding = new WeakMap<
  Fetcher,
  { handler: StatelessMcpHandler; analyticsRef: { current?: AnalyticsEngineDataset } }
>();
const mcpHandlerByUrl = new Map<
  string,
  { handler: StatelessMcpHandler; analyticsRef: { current?: AnalyticsEngineDataset } }
>();
let nativeBindingHandler:
  | {
      handler: StatelessMcpHandler;
      envRef: BibleApiEnv;
      analyticsRef: { current?: AnalyticsEngineDataset };
    }
  | undefined;

function isNativeWorkerdFetcher(fetcher: Fetcher): boolean {
  const proto = Object.getPrototypeOf(fetcher);
  if (proto === null || proto === Object.prototype) {
    return false;
  }
  if (Object.prototype.hasOwnProperty.call(fetcher, "fetch")) {
    return false;
  }
  if (fetcher.constructor?.name !== "Fetcher" || typeof fetcher.fetch !== "function") {
    return false;
  }
  try {
    return /\[native code\]/.test(Function.prototype.toString.call(fetcher.fetch));
  } catch {
    return false;
  }
}

function buildStatelessHandler(
  apiEnv: BibleApiEnv,
  analyticsRef: { current?: AnalyticsEngineDataset }
): StatelessMcpHandler {
  const baseFetchApi = createFetchApi(apiEnv);
  const onToolCall = (toolName: string, status: "ok" | "error", durationMs: number) => {
    try {
      analyticsRef.current?.writeDataPoint({
        blobs: ["mcp_tool", toolName, status],
        doubles: [1, durationMs],
        indexes: ["mcp_tool"],
      });
    } catch {
      // Analytics must never fail a tool invocation
    }
  };
  // Public, unauthenticated, read-only MCP endpoint accessed by arbitrary browser-based clients
  return createMcpHandler(
    (reqCtx) => {
      const clientIp = getClientIp(reqCtx.requestInfo);
      const fetchApi: FetchApi = clientIp
        ? (path, opts) => baseFetchApi(path, { ...opts, clientIp })
        : baseFetchApi;
      return createServer(fetchApi, { onToolCall });
    },
    {
      allowedOriginHostnames: "*",
    }
  );
}

function getMcpHandler(env: Env): StatelessMcpHandler {
  if (env.BIBLE_API) {
    // Always check WeakMap keyed by Fetcher identity first.
    const byIdentity = mcpHandlerByBinding.get(env.BIBLE_API);
    if (byIdentity) {
      byIdentity.analyticsRef.current = env.ANALYTICS;
      if (nativeBindingHandler && byIdentity.handler === nativeBindingHandler.handler) {
        nativeBindingHandler.envRef.BIBLE_API = env.BIBLE_API;
      }
      return byIdentity.handler;
    }

    if (isNativeWorkerdFetcher(env.BIBLE_API)) {
      if (!nativeBindingHandler) {
        const envRef: BibleApiEnv = { BIBLE_API: env.BIBLE_API };
        const analyticsRef: { current?: AnalyticsEngineDataset } = { current: env.ANALYTICS };
        nativeBindingHandler = {
          envRef,
          analyticsRef,
          handler: buildStatelessHandler(envRef, analyticsRef),
        };
      } else {
        nativeBindingHandler.envRef.BIBLE_API = env.BIBLE_API;
        nativeBindingHandler.analyticsRef.current = env.ANALYTICS;
      }
      mcpHandlerByBinding.set(env.BIBLE_API, {
        handler: nativeBindingHandler.handler,
        analyticsRef: nativeBindingHandler.analyticsRef,
      });
      return nativeBindingHandler.handler;
    }

    const analyticsRef: { current?: AnalyticsEngineDataset } = { current: env.ANALYTICS };
    const created = {
      handler: buildStatelessHandler({ BIBLE_API: env.BIBLE_API }, analyticsRef),
      analyticsRef,
    };
    mcpHandlerByBinding.set(env.BIBLE_API, created);
    return created.handler;
  }

  const normalizedUrl = (env.BIBLE_API_URL || DEFAULT_BIBLE_API_URL).replace(/\/+$/, "");
  let cached = mcpHandlerByUrl.get(normalizedUrl);
  if (!cached) {
    if (mcpHandlerByUrl.size >= MAX_CACHED_URL_HANDLERS) {
      const oldestKey = mcpHandlerByUrl.keys().next().value;
      if (oldestKey !== undefined) {
        mcpHandlerByUrl.delete(oldestKey);
      }
    }
    const analyticsRef: { current?: AnalyticsEngineDataset } = { current: env.ANALYTICS };
    cached = {
      handler: buildStatelessHandler({ BIBLE_API_URL: normalizedUrl }, analyticsRef),
      analyticsRef,
    };
    mcpHandlerByUrl.set(normalizedUrl, cached);
  } else {
    cached.analyticsRef.current = env.ANALYTICS;
  }
  return cached.handler;
}

// Short-lived isolate cache for /v1/health probes so burst health checks do not
// hammer upstream D1 while still detecting outages within 10 seconds.
interface HealthProbeState {
  cached?: { ok: boolean; expiresAt: number };
  inFlight?: Promise<boolean>;
}

const healthStateByBinding = new WeakMap<Fetcher, HealthProbeState>();
const healthStateByUrl = new Map<string, HealthProbeState>();
let nativeHealthState: HealthProbeState | undefined;

function getHealthProbeState(env: Env): HealthProbeState {
  if (env.BIBLE_API) {
    const existing = healthStateByBinding.get(env.BIBLE_API);
    if (existing) return existing;

    if (isNativeWorkerdFetcher(env.BIBLE_API)) {
      if (!nativeHealthState) {
        nativeHealthState = {};
      }
      healthStateByBinding.set(env.BIBLE_API, nativeHealthState);
      return nativeHealthState;
    }

    const created: HealthProbeState = {};
    healthStateByBinding.set(env.BIBLE_API, created);
    return created;
  }

  const normalizedUrl = (env.BIBLE_API_URL || DEFAULT_BIBLE_API_URL).replace(/\/+$/, "");
  let state = healthStateByUrl.get(normalizedUrl);
  if (!state) {
    if (healthStateByUrl.size >= MAX_CACHED_URL_HANDLERS) {
      const oldestKey = healthStateByUrl.keys().next().value;
      if (oldestKey !== undefined) {
        healthStateByUrl.delete(oldestKey);
      }
    }
    state = {};
    healthStateByUrl.set(normalizedUrl, state);
  }
  return state;
}

async function probeUpstreamHealth(env: Env): Promise<boolean> {
  const state = getHealthProbeState(env);
  const nowMs = Date.now();
  if (state.cached && nowMs < state.cached.expiresAt) {
    return state.cached.ok;
  }
  if (state.inFlight) {
    return state.inFlight;
  }

  const probe = (async () => {
    const signal =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS)
        : undefined;
    const init: RequestInit | undefined = signal ? { signal } : undefined;

    let upstreamOk = false;
    try {
      let response: Response;
      if (env.BIBLE_API) {
        response = init
          ? await env.BIBLE_API.fetch("https://internal/v1/health", init)
          : await env.BIBLE_API.fetch("https://internal/v1/health");
      } else {
        const baseUrl = (env.BIBLE_API_URL || DEFAULT_BIBLE_API_URL).replace(/\/+$/, "");
        const healthUrl = `${baseUrl}/v1/health`;
        response = init ? await fetch(healthUrl, init) : await fetch(healthUrl);
      }
      upstreamOk = response.ok;
      // Drain/cancel body to avoid holding open sockets in workerd
      if (response.body && typeof response.body.cancel === "function") {
        await response.body.cancel().catch(() => {});
      }
    } catch {
      upstreamOk = false;
    }

    state.cached = {
      ok: upstreamOk,
      expiresAt: Date.now() + HEALTH_CHECK_CACHE_TTL_MS,
    };
    return upstreamOk;
  })();

  state.inFlight = probe;
  try {
    return await probe;
  } finally {
    if (state.inFlight === probe) {
      state.inFlight = undefined;
    }
  }
}

async function handleHealthCheck(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
      status: 405,
      headers: {
        "Content-Type": "application/json",
        Allow: "GET, HEAD",
        "Cache-Control": "no-store",
      },
    });
  }

  const rateLimited = await checkEdgeRateLimit(request, env);
  if (rateLimited) {
    return rateLimited;
  }

  const upstreamOk = await probeUpstreamHealth(env);
  const status = upstreamOk ? 200 : 503;
  const body =
    request.method === "HEAD"
      ? null
      : JSON.stringify({
          status: upstreamOk ? "ok" : "degraded",
          version: SERVER_INFO.version,
        });

  return new Response(body, {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

async function handleRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  // Health check
  if (path === "/health") {
    return handleHealthCheck(request, env);
  }

  // Favicon
  if (path === "/favicon.svg" || path === "/favicon.ico") {
    return new Response(FAVICON_SVG, {
      headers: {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "public, max-age=86400",
      },
    });
  }

  // Server info at root
  if (path === "/" || path === "") {
    return new Response(SERVER_INFO_JSON, {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  // Stateless MCP protocol handler (SDK v2 factory invokes createServer per request)
  if (path === "/mcp" || path.startsWith("/mcp/")) {
    const rateLimited = await checkEdgeRateLimit(request, env);
    if (rateLimited) {
      return rateLimited;
    }

    if (request.method !== "POST") {
      return getMcpHandler(env)(request, env, ctx);
    }

    const bodyText = await readBodyCapped(request, MAX_MCP_BODY_BYTES);
    if (bodyText === null) {
      return mcpRequestError(413, "Request body too large");
    }
    const messages = countJsonRpcMessages(bodyText);
    if (messages > MAX_MCP_BATCH_MESSAGES) {
      return mcpRequestError(
        400,
        `Invalid Request: Batch must not exceed ${MAX_MCP_BATCH_MESSAGES} messages`
      );
    }
    // The first message was charged above; charge the rest of a batch here.
    const batchRateLimited = await checkEdgeRateLimit(request, env, messages - 1);
    if (batchRateLimited) {
      return batchRateLimited;
    }

    const forwardedHeaders = new Headers(request.headers);
    forwardedHeaders.delete("content-length");
    const forwarded = new Request(request.url, {
      method: request.method,
      headers: forwardedHeaders,
      body: bodyText,
      signal: request.signal,
    });
    return getMcpHandler(env)(forwarded, env, ctx);
  }

  // Redirect common variations to the right place
  if (path === "/api" || path === "/connect") {
    return new Response(null, {
      status: 301,
      headers: { Location: `${url.origin}/mcp` },
    });
  }

  // 404 for other paths
  return new Response("Not Found. Visit / for info or /mcp for the MCP endpoint.", {
    status: 404,
    headers: { "Content-Type": "text/plain" },
  });
}

// =============================================================================
// Export Handler
// =============================================================================
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const response = await handleRequest(request, env, ctx);
    return withSecurityHeaders(response);
  },
};
