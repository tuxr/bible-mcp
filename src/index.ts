import { createMcpHandler, type StatelessMcpHandler } from "agents/mcp/server";
import {
  createFetchApi,
  type BibleApiEnv,
  type FetchApi,
} from "./api-client.ts";
import { createServer } from "./mcp-server.ts";

export interface Env extends BibleApiEnv {
  MCP_RATE_LIMITER?: RateLimit;
}

export const MCP_RATE_LIMIT_PERIOD_SECONDS = 60;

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
export const SERVER_INFO = {
  name: "Lucet Bible MCP",
  version: "2.2.0",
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
export function getClientIp(request?: Request): string | undefined {
  const ip = request?.headers.get("cf-connecting-ip")?.trim();
  return ip || undefined;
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
// Per-env Stateless MCP Handler cache (preserves isolate LRU cache, fresh McpServer per request)
// =============================================================================
const mcpHandlerByEnv = new WeakMap<Env, StatelessMcpHandler>();

function getMcpHandler(env: Env): StatelessMcpHandler {
  let cached = mcpHandlerByEnv.get(env);
  if (!cached) {
    const baseFetchApi = createFetchApi(env);
    // Public, unauthenticated, read-only MCP endpoint accessed by arbitrary browser-based clients
    cached = createMcpHandler(
      (reqCtx) => {
        const clientIp = getClientIp(reqCtx.requestInfo);
        const fetchApi: FetchApi = clientIp
          ? (path, opts) => baseFetchApi(path, { ...opts, clientIp })
          : baseFetchApi;
        return createServer(fetchApi);
      },
      {
        allowedOriginHostnames: "*",
      }
    );
    mcpHandlerByEnv.set(env, cached);
  }
  return cached;
}

async function handleRequest(
  request: Request,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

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
    if (env.MCP_RATE_LIMITER && request.method !== "OPTIONS") {
      const key = getClientIp(request) ?? "unknown";
      try {
        const { success } = await env.MCP_RATE_LIMITER.limit({ key });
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
    }

    return getMcpHandler(env)(request, env, ctx);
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
