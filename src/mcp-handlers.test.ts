import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { McpServer } from "@modelcontextprotocol/server";
import { createServer, isChapterReference, TRANSLATION_DESCRIPTION } from "./mcp-server.ts";
import {
  createRouteMockFetchApi,
  createTestFetchApi,
  MOCK_KJV_VERSE_RESPONSE,
  MOCK_TRANSLATIONS,
  MOCK_WEB_VERSE_RESPONSE,
  MOCK_WLC_CHAPTER_RESPONSE,
  MOCK_WLC_VERSE_RESPONSE,
  mockRateLimitResponse,
} from "./test-helpers.ts";

const RATE_LIMIT_MESSAGE =
  "Rate limit exceeded. Please try again in 30 seconds.";

const expectedMcpError = {
  content: [{ type: "text", text: `Error: ${RATE_LIMIT_MESSAGE}` }],
  isError: true,
};

const expectedMcpAppError = {
  ...expectedMcpError,
  structuredContent: { error: RATE_LIMIT_MESSAGE, retryable: true },
};

const TOOLS_WITH_TRANSLATION = [
  "get_cross_references",
  "get_verse",
  "get_chapter",
  "search_bible",
  "get_random_verse",
  "read_bible",
] as const;

const PROMPTS_WITH_TRANSLATION = [
  "daily-verse",
  "study-passage",
  "topical-search",
] as const;

async function withMcpClient<T>(
  server: McpServer,
  fn: (client: Client) => Promise<T>
): Promise<T> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });

  await server.connect(serverTransport);
  await client.connect(clientTransport);

  try {
    return await fn(client);
  } finally {
    await client.close();
    await server.close();
  }
}

async function callMcpTool(
  server: McpServer,
  name: string,
  args: Record<string, unknown> = {}
) {
  return withMcpClient(server, (client) =>
    client.callTool({ name, arguments: args })
  );
}

function createRateLimitedServer() {
  const fetchApi = createTestFetchApi(async () => mockRateLimitResponse(30));
  return createServer(fetchApi);
}

function createBibleDataServer() {
  const { fetchApi } = createRouteMockFetchApi((path) => {
    if (path === "/translations") {
      return MOCK_TRANSLATIONS;
    }
    if (path.startsWith("/chapters/") && path.includes("translation=wlc")) {
      return MOCK_WLC_CHAPTER_RESPONSE;
    }
    if (path.startsWith("/chapters/")) {
      return {
        ...MOCK_WLC_CHAPTER_RESPONSE,
        translation: MOCK_WEB_VERSE_RESPONSE.translation,
        verses: [{ verse: 16, text: MOCK_WEB_VERSE_RESPONSE.text }],
      };
    }
    if (path.startsWith("/random") && path.includes("translation=wlc")) {
      return MOCK_WLC_VERSE_RESPONSE;
    }
    if (path.startsWith("/random")) {
      return MOCK_WEB_VERSE_RESPONSE;
    }
    if (path.startsWith("/verses/") && path.includes("translation=wlc")) {
      return MOCK_WLC_VERSE_RESPONSE;
    }
    if (path.startsWith("/verses/") && path.includes("translation=custom")) {
      return {
        ...MOCK_WEB_VERSE_RESPONSE,
        translation: { id: "custom", name: "Custom Translation", language: "en" },
      };
    }
    if (path.startsWith("/verses/")) {
      return MOCK_WEB_VERSE_RESPONSE;
    }
    if (path.startsWith("/search?") && path.includes("translation=wlc")) {
      return {
        query: "אלהים",
        translation: "wlc",
        total: 1,
        results: [
          {
            reference: "Genesis 1:1",
            book: "GEN",
            book_name: "Genesis",
            chapter: 1,
            verse: 1,
            text: MOCK_WLC_VERSE_RESPONSE.text,
          },
        ],
      };
    }
    if (path.startsWith("/search?")) {
      return {
        query: "love",
        translation: "web",
        total: 1,
        results: [
          {
            reference: "John 3:16",
            book: "JHN",
            book_name: "John",
            chapter: 3,
            verse: 16,
            text: MOCK_WEB_VERSE_RESPONSE.text,
          },
        ],
      };
    }
    return "NOT_FOUND";
  });

  return createServer(fetchApi);
}

describe("MCP tool handlers (integration)", () => {
  const rateLimitedTools: Array<{
    tool: string;
    args: Record<string, unknown>;
    expected: typeof expectedMcpError | typeof expectedMcpAppError;
  }> = [
    {tool:"get_cross_references",args:{reference:"John 3:16"},expected:expectedMcpError},
    {
      tool: "get_verse",
      args: { reference: "John 3:16" },
      expected: expectedMcpError,
    },
    {
      tool: "get_chapter",
      args: { book: "John", chapter: 3 },
      expected: expectedMcpError,
    },
    {
      tool: "search_bible",
      args: { query: "love" },
      expected: expectedMcpError,
    },
    {
      tool: "get_random_verse",
      args: {},
      expected: expectedMcpError,
    },
    {
      tool: "list_books",
      args: {},
      expected: expectedMcpError,
    },
    {
      tool: "list_translations",
      args: {},
      expected: expectedMcpError,
    },
    {
      tool: "compare_translations",
      args: { reference: "John 3:16", translations: ["bsb", "web"] },
      expected: expectedMcpError,
    },
    {
      tool: "lookup_lexicon",
      args: { id: "G25" },
      expected: expectedMcpError,
    },
    {
      tool: "find_word_occurrences",
      args: { id: "G25" },
      expected: expectedMcpError,
    },
    {
      tool: "read_bible",
      args: { reference: "John 3:16" },
      expected: expectedMcpAppError,
    },
    {
      tool: "read_bible",
      args: { reference: "Genesis 1" },
      expected: expectedMcpAppError,
    },
  ];

  for (const { tool, args, expected } of rateLimitedTools) {
    const label =
      tool === "read_bible"
        ? `${tool} (${args.reference})`
        : tool;

    it(`returns MCP error shape for rate-limited ${label}`, async () => {
      const result = await callMcpTool(createRateLimitedServer(), tool, args);

      assert.equal(result.isError, true);
      assert.deepEqual(result.content, expected.content);

      if ("structuredContent" in expected) {
        assert.deepEqual(result.structuredContent, expected.structuredContent);
      } else {
        assert.equal(result.structuredContent, undefined);
      }
    });
  }
});

describe("MCP translation support", () => {
  it("translationSchema description documents WLC OT-only constraint", () => {
    assert.match(TRANSLATION_DESCRIPTION, /'wlc'/);
    assert.match(TRANSLATION_DESCRIPTION, /Hebrew Old Testament only/);
    assert.match(TRANSLATION_DESCRIPTION, /NT references return no results/);
    assert.match(TRANSLATION_DESCRIPTION, /list_translations/);
  });
  it("propagates translationSchema description to all tools and prompts", async () => {
    const server = createBibleDataServer();

    const { tools, prompts } = await withMcpClient(server, async (client) => {
      const [toolsResult, promptsResult] = await Promise.all([
        client.listTools(),
        client.listPrompts(),
      ]);
      return { tools: toolsResult.tools, prompts: promptsResult.prompts };
    });

    for (const toolName of TOOLS_WITH_TRANSLATION) {
      const tool = tools.find((entry) => entry.name === toolName);
      assert.ok(tool, `expected tool ${toolName}`);
      const properties = tool.inputSchema?.properties as
        | Record<string, { description?: string }>
        | undefined;
      const description = properties?.translation?.description;
      assert.equal(description, TRANSLATION_DESCRIPTION);
    }

    for (const promptName of PROMPTS_WITH_TRANSLATION) {
      const prompt = prompts.find((entry) => entry.name === promptName);
      assert.ok(prompt, `expected prompt ${promptName}`);
      const description = prompt.arguments?.find((arg) => arg.name === "translation")
        ?.description;
      assert.equal(description, TRANSLATION_DESCRIPTION);
    }
  });

  it("logs a tool that throws, because the SDK answers it like any other result", async (t) => {
    const log = t.mock.method(console, "error", () => {});
    const fault = new TypeError("unexpected shape");
    const server = createServer(
      async () => {
        throw fault;
      },
      { onToolCall: () => {} }
    );
    const result = await callMcpTool(server, "list_translations");
    assert.equal(result.isError, true);
    assert.deepEqual(log.mock.calls[0]?.arguments, ["MCP tool failed (list_translations):", fault]);
  });

  it("list_translations includes WLC in mocked API data and attaches typed structuredContent with direction/script", async () => {
    const { fetchApi } = createRouteMockFetchApi((path) => {
      if (path === "/translations") {
        return [
          ...MOCK_TRANSLATIONS,
          {
            id: "svd",
            name: "Smith & Van Dyck Arabic",
            language: "ar",
            license: "Public Domain",
            description: "Arabic Bible translation",
            direction: "rtl",
            script: "Arab",
            has_words: false,
            has_layout: true,
            has_segments: false,
          },
        ];
      }
      return "NOT_FOUND";
    });
    const result = await callMcpTool(createServer(fetchApi), "list_translations");

    assert.equal(result.isError, undefined);
    const content = result.content as Array<{ type: string; text: string }>;
    const text = content[0].text;
    assert.match(text, /WLC/);
    assert.match(text, /Westminster Leningrad Codex/);
    assert.match(text, /Language: he/);

    const structured = result.structuredContent as {
      translations?: Array<{
        id: string;
        name: string;
        shortName: string;
        language: string;
        direction: string;
        script: string;
        has_layout?: boolean;
      }>;
    };
    assert.ok(Array.isArray(structured?.translations));
    const wlc = structured.translations!.find((t) => t.id === "wlc");
    assert.equal(wlc?.direction, "rtl");
    assert.equal(wlc?.script, "Hebr");
    const svd = structured.translations!.find((t) => t.id === "svd");
    assert.equal(svd?.direction, "rtl");
    assert.equal(svd?.script, "Arab");
    assert.equal(svd?.has_layout, true);
    const web = structured.translations!.find((t) => t.id === "web");
    assert.equal(web?.direction, "ltr");
    assert.equal(web?.script, "Latn");
  });

  it("get_verse omits translation query param when translation is not provided", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/verses/")) {
        return MOCK_WEB_VERSE_RESPONSE;
      }
      return "NOT_FOUND";
    });
    const result = await callMcpTool(createServer(fetchApi), "get_verse", {
      reference: "John 3:16",
    });

    assert.equal(result.isError, undefined);
    const versePath = requestedPaths.find((path) => path.startsWith("/verses/"));
    assert.ok(versePath);
    assert.doesNotMatch(versePath!, /translation=/);
  });

  it("get_verse returns not-found for WLC NT reference", async () => {
    const { fetchApi } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/verses/") && path.includes("translation=wlc")) {
        return "NOT_FOUND";
      }
      return "NOT_FOUND";
    });
    const result = await callMcpTool(createServer(fetchApi), "get_verse", {
      reference: "John 3:16",
      translation: "wlc",
    });

    assert.equal(result.isError, true);
    const content = result.content as Array<{ type: string; text: string }>;
    assert.match(content[0].text, /Could not find passage: John 3:16/);
  });

  it("get_chapter forwards translation=wlc and returns Hebrew chapter text", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/chapters/")) {
        return MOCK_WLC_CHAPTER_RESPONSE;
      }
      return "NOT_FOUND";
    });
    const result = await callMcpTool(createServer(fetchApi), "get_chapter", {
      book: "Genesis",
      chapter: 1,
      translation: "wlc",
    });

    assert.equal(result.isError, undefined);
    const content = result.content as Array<{ type: string; text: string }>;
    const text = content[0].text;
    assert.match(text, /Genesis 1/);
    assert.match(text, /Westminster Leningrad Codex/);
    assert.match(text, /בְּרֵאשִׁית/);
    assert.ok(requestedPaths.some((path) => path.includes("translation=wlc")));
    assert.ok(requestedPaths.some((path) => path.startsWith("/chapters/")));
  });

  it("get_random_verse forwards translation=wlc and returns Hebrew text", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/random")) {
        return MOCK_WLC_VERSE_RESPONSE;
      }
      return "NOT_FOUND";
    });
    const result = await callMcpTool(createServer(fetchApi), "get_random_verse", {
      translation: "wlc",
    });

    assert.equal(result.isError, undefined);
    const content = result.content as Array<{ type: string; text: string }>;
    const text = content[0].text;
    assert.match(text, /Genesis 1:1/);
    assert.match(text, /בְּרֵאשִׁית/);
    assert.ok(requestedPaths.some((path) => path.includes("translation=wlc")));
    assert.ok(requestedPaths.some((path) => path.startsWith("/random")));
  });

  it("normalizes translation parameter to lowercase", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/verses/")) {
        return MOCK_KJV_VERSE_RESPONSE;
      }
      return "NOT_FOUND";
    });
    const result = await callMcpTool(createServer(fetchApi), "get_verse", {
      reference: "John 3:16",
      translation: "KJV",
    });

    assert.equal(result.isError, undefined);
    const content = result.content as Array<{ type: string; text: string }>;
    const text = content[0].text;
    assert.match(text, /King James Version/);
    assert.ok(requestedPaths.some((path) => path.includes("translation=kjv")));
  });

  it("search_bible forwards translation parameter and returns Hebrew text", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/search?")) {
        return {
          query: "אלהים",
          translation: "wlc",
          total: 1,
          results: [
            {
              ...MOCK_WLC_VERSE_RESPONSE.verses[0],
              reference: "Genesis 1:1",
            },
          ],
        };
      }
      return "NOT_FOUND";
    });
    const result = await callMcpTool(createServer(fetchApi), "search_bible", {
      query: "אלהים",
      translation: "wlc",
    });

    assert.equal(result.isError, undefined);
    const content = result.content as Array<{ type: string; text: string }>;
    const text = content[0].text;
    assert.match(text, /Genesis 1:1/);
    assert.match(text, /בְּרֵאשִׁית/);
    assert.ok(requestedPaths.some((path) => path.includes("translation=wlc")));
  });

  it("search_bible forwards offset and accepts a limit of 100", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/search?")) {
        return {
          query: "love",
          translation: "web",
          total: 125,
          results: [
            {
              reference: "John 3:16",
              book: "JHN",
              book_name: "John",
              chapter: 3,
              verse: 16,
              text: MOCK_WEB_VERSE_RESPONSE.text,
            },
          ],
        };
      }
      return "NOT_FOUND";
    });
    const result = await callMcpTool(createServer(fetchApi), "search_bible", {
      query: "love",
      limit: 100,
      offset: 100,
    });

    assert.equal(result.isError, undefined);
    assert.ok(requestedPaths.some((path) =>
      path.includes("limit=100") && path.includes("offset=100")
    ));
  });

  it("search_bible reports the total for an empty high-offset page", async () => {
    const { fetchApi } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/search?")) {
        return { query: "love", translation: "web", total: 125, results: [] };
      }
      return "NOT_FOUND";
    });
    const result = await callMcpTool(createServer(fetchApi), "search_bible", {
      query: "love",
      offset: 200,
    });

    assert.equal(result.isError, undefined);
    const content = result.content as Array<{ type: string; text: string }>;
    assert.match(content[0].text, /Found: 125 results \(showing 0\)/);
    assert.doesNotMatch(content[0].text, /No results found/);
  });

  it("search_bible rejects queries longer than 500 characters without calling upstream", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi(() => ({
      query: "",
      translation: "web",
      total: 0,
      results: [],
    }));
    const server = createServer(fetchApi);

    const tooLong = await callMcpTool(server, "search_bible", {
      query: "a".repeat(501),
    });
    assert.equal(tooLong.isError, true);
    assert.equal(requestedPaths.length, 0);

    const whitespaceOnly = await callMcpTool(server, "search_bible", {
      query: "   ",
    });
    assert.equal(whitespaceOnly.isError, true);
    assert.equal(requestedPaths.length, 0);

    // Boundary: exactly 500 chars is allowed
    const atLimit = await callMcpTool(server, "search_bible", {
      query: "a".repeat(500),
    });
    assert.equal(atLimit.isError, undefined);
    assert.equal(requestedPaths.length, 1);
  });

  it("search_bible rejects offset + limit > 1000 without calling upstream and allows sum === 1000", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi(() => ({
      query: "love",
      translation: "web",
      total: 1000,
      results: [],
    }));
    const server = createServer(fetchApi);

    // Explicit limit pushing window past 1000
    const explicitOver = await callMcpTool(server, "search_bible", {
      query: "love",
      offset: 950,
      limit: 100,
    });
    assert.equal(explicitOver.isError, true);
    const explicitText = (explicitOver.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(explicitText, /offset \+ limit must not exceed 1000/);
    assert.equal(requestedPaths.length, 0);

    // Default limit (20) + offset 990 = 1010 > 1000
    const defaultLimitOver = await callMcpTool(server, "search_bible", {
      query: "love",
      offset: 990,
    });
    assert.equal(defaultLimitOver.isError, true);
    const defaultText = (defaultLimitOver.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(defaultText, /offset \+ limit must not exceed 1000/);
    assert.equal(requestedPaths.length, 0);

    // Boundary: offset 900 + limit 100 === 1000 is allowed
    const atWindow = await callMcpTool(server, "search_bible", {
      query: "love",
      offset: 900,
      limit: 100,
    });
    assert.equal(atWindow.isError, undefined);
    assert.equal(requestedPaths.length, 1);
  });

  it("read_bible includes RTL direction metadata for WLC verse view", async () => {
    const result = await callMcpTool(createBibleDataServer(), "read_bible", {
      reference: "Genesis 1:1",
      translation: "wlc",
    });

    assert.equal(result.isError, undefined);
    const structured = result.structuredContent as {
      viewType?: string;
      direction?: string;
      language?: string;
      translation?: { id: string };
      verses?: Array<{ text: string }>;
    };
    assert.equal(structured.viewType, "verses");
    assert.equal(structured.direction, "rtl");
    assert.equal(structured.language, "he");
    assert.equal(structured.translation?.id, "wlc");
    assert.match(structured.verses?.[0]?.text ?? "", /בְּרֵאשִׁית/);
  });

  it("names the tool's own task when only a testament was given", async () => {
    for (const [error, books, verse] of [
      ["Database temporarily unavailable", /Unable to list books for the New Testament/, /Unable to get a random verse from the New Testament/],
      ["not found", /Could not list books for the New Testament/, /Could not find a random verse in the New Testament/],
    ] as const) {
      const { fetchApi } = createRouteMockFetchApi(() => ({ error }));
      const textFor = async (tool: string) => {
        const result = await callMcpTool(createServer(fetchApi), tool, { testament: "NT" });
        assert.equal(result.isError, true);
        return (result.content as Array<{ type: string; text: string }>)[0].text;
      };
      assert.match(await textFor("list_books"), books);
      assert.match(await textFor("get_random_verse"), verse);
    }
  });

  it("treats an empty testament as omitted", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi(() => "NOT_FOUND");
    await callMcpTool(createServer(fetchApi), "get_random_verse", { testament: "" });
    await callMcpTool(createServer(fetchApi), "list_books", { testament: " " });
    await callMcpTool(createServer(fetchApi), "search_bible", { query: "love", testament: "" });
    assert.equal(requestedPaths.length, 3);
    assert.ok(requestedPaths.every((path) => !path.includes("testament")), requestedPaths.join(" "));
  });

  it("treats an empty translation as omitted", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi(() => "NOT_FOUND");
    for (const translation of ["", "  "]) {
      await callMcpTool(createServer(fetchApi), "read_bible", { reference: "John 3:16", translation });
      await callMcpTool(createServer(fetchApi), "get_verse", { reference: "John 3:16", translation });
    }
    const paths = ["/verses/John%203%3A16?translation=web&segments=1", "/verses/John%203%3A16"];
    assert.deepEqual(requestedPaths, [...paths, ...paths]);
  });

  it("read_bible uses the API Hebrew language for an arbitrary translation ID", async () => {
    const { fetchApi } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/verses/")) {
        return {
          ...MOCK_WLC_VERSE_RESPONSE,
          translation: { id: "custom-hebrew", name: "Custom Hebrew", language: "he" },
        };
      }
      return "NOT_FOUND";
    });
    const result = await callMcpTool(createServer(fetchApi), "read_bible", {
      reference: "Genesis 1:1",
      translation: "custom-hebrew",
    });

    assert.equal(result.isError, undefined);
    const structured = result.structuredContent as {
      direction?: string;
      language?: string;
      translation?: { id: string; language?: string };
    };
    assert.equal(structured.direction, "rtl");
    assert.equal(structured.language, "he");
    assert.equal(structured.translation?.id, "custom-hebrew");
    assert.equal(structured.translation?.language, "he");
  });

  it("read_bible includes RTL direction metadata for WLC chapter view", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/chapters/")) {
        return MOCK_WLC_CHAPTER_RESPONSE;
      }
      return "NOT_FOUND";
    });
    const result = await callMcpTool(createServer(fetchApi), "read_bible", {
      reference: "Genesis 1",
      translation: "wlc",
    });

    assert.equal(result.isError, undefined);
    const structured = result.structuredContent as {
      viewType?: string;
      direction?: string;
      language?: string;
      translation?: { id: string };
      verses?: Array<{ text: string }>;
    };
    assert.equal(structured.viewType, "chapter");
    assert.equal(structured.direction, "rtl");
    assert.equal(structured.language, "he");
    assert.equal(structured.translation?.id, "wlc");
    assert.match(structured.verses?.[0]?.text ?? "", /בְּרֵאשִׁית/);
    assert.ok(requestedPaths.some((path) => path.startsWith("/chapters/")));
    assert.ok(requestedPaths.some((path) => path.includes("translation=wlc")));
  });

  it("read_bible requests segments and preserves them for WEB and TCGNT verse views", async () => {
    const jesusText = "For God so loved the world.";
    const segments = [{ text: jesusText, speaker: "jesus" as const }];
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/verses/")) {
        const translation = path.includes("translation=tcgnt") ? "tcgnt" : "web";
        return {
          ...MOCK_WEB_VERSE_RESPONSE,
          translation: {
            id: translation,
            name: translation.toUpperCase(),
            language: translation === "tcgnt" ? "grc" : "en",
          },
          verses: [{ ...MOCK_WEB_VERSE_RESPONSE.verses[0], text: jesusText, segments }],
          text: jesusText,
        };
      }
      return "NOT_FOUND";
    });

    for (const translation of ["web", "tcgnt"]) {
      const result = await callMcpTool(createServer(fetchApi), "read_bible", {
        reference: "John 3:16",
        translation,
      });
      const structured = result.structuredContent as {
        verses?: Array<{ text: string; segments?: typeof segments }>;
      };
      assert.deepEqual(structured.verses?.[0], {
        verse: 16,
        text: jesusText,
        segments,
      });
    }

    assert.ok(requestedPaths.every((path) => path.includes("segments=1")));
  });

  it("read_bible preserves mixed speaker segments and falls back to text when omitted", async () => {
    const mixedText = "Then Jesus answered, “It is written.”";
    const mixedSegments = [
      { text: "Then Jesus answered, “", speaker: "narrator" as const },
      { text: "It is written.", speaker: "jesus" as const },
      { text: "”", speaker: "narrator" as const },
    ];
    const { fetchApi } = createRouteMockFetchApi((path) => {
      if (path.includes("Matthew%204%3A4")) {
        return {
          ...MOCK_WEB_VERSE_RESPONSE,
          reference: "Matthew 4:4",
          verses: [{ ...MOCK_WEB_VERSE_RESPONSE.verses[0], verse: 4, text: mixedText, segments: mixedSegments }],
          text: mixedText,
        };
      }
      if (path.includes("John%2011%3A35") || path.includes("Genesis%201%3A1")) {
        return MOCK_WEB_VERSE_RESPONSE;
      }
      return "NOT_FOUND";
    });

    const mixedResult = await callMcpTool(createServer(fetchApi), "read_bible", {
      reference: "Matthew 4:4",
    });
    const mixedVerses = (mixedResult.structuredContent as {
      verses?: Array<{ text: string; segments?: typeof mixedSegments }>;
    }).verses;
    assert.deepEqual(mixedVerses?.[0]?.segments, mixedSegments);
    assert.equal(mixedVerses?.[0]?.segments?.map((segment) => segment.text).join(""), mixedText);

    for (const reference of ["John 11:35", "Genesis 1:1"]) {
      const result = await callMcpTool(createServer(fetchApi), "read_bible", { reference });
      const verse = (result.structuredContent as {
        verses?: Array<{ text: string; segments?: unknown }>;
      }).verses?.[0];
      assert.equal(verse?.text, MOCK_WEB_VERSE_RESPONSE.text);
      assert.equal(verse?.segments, undefined);
    }
  });

  it("read_bible chapter requests segments while search and random do not", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/chapters/")) return MOCK_WLC_CHAPTER_RESPONSE;
      if (path.startsWith("/search?")) return { query: "love", translation: "web", total: 0, results: [] };
      if (path.startsWith("/random")) return MOCK_WEB_VERSE_RESPONSE;
      return "NOT_FOUND";
    });

    await callMcpTool(createServer(fetchApi), "read_bible", { reference: "Genesis 1" });
    await callMcpTool(createServer(fetchApi), "search_bible", { query: "love" });
    await callMcpTool(createServer(fetchApi), "get_random_verse", {});

    const chapterPath = requestedPaths.find((path) => path.startsWith("/chapters/"));
    assert.ok(chapterPath?.includes("segments=1"));
    assert.ok(requestedPaths.filter((path) => /^(\/search\?|\/random)/.test(path))
      .every((path) => !path.includes("segments=")));
  });
});

describe("isChapterReference", () => {
  it("recognizes single chapter references (including Jude 1, Obadiah 1, PS2 1) and rejects single-chapter verse refs, comma-lists, and invalid inputs", () => {
    assert.deepEqual(isChapterReference("Genesis 1"), { isChapter: true, book: "Genesis", chapter: 1 });
    assert.deepEqual(isChapterReference("1 John 3"), { isChapter: true, book: "1 John", chapter: 3 });
    assert.deepEqual(isChapterReference("  Psalm 23  "), { isChapter: true, book: "Psalm", chapter: 23 });
    assert.deepEqual(isChapterReference("Jude 1"), { isChapter: true, book: "Jude", chapter: 1 });
    assert.deepEqual(isChapterReference("Obadiah 1"), { isChapter: true, book: "Obadiah", chapter: 1 });
    for (const apBook of ["PS2", "MAN", "SUS", "BEL", "LJE", "S3Y"]) {
      assert.deepEqual(isChapterReference(`${apBook} 1`), {
        isChapter: true,
        book: apBook,
        chapter: 1,
      });
      assert.deepEqual(isChapterReference(`${apBook} 5`), { isChapter: false });
    }
    assert.deepEqual(isChapterReference("Epistle of Jeremiah 5"), { isChapter: false });
    assert.deepEqual(isChapterReference("Prayer of Azariah 5"), { isChapter: false });
    assert.deepEqual(isChapterReference("Jude 5"), { isChapter: false });
    assert.deepEqual(isChapterReference("Philemon 6"), { isChapter: false });
    assert.deepEqual(isChapterReference("3 John 4"), { isChapter: false });
    assert.deepEqual(isChapterReference("Obadiah 3"), { isChapter: false });
    assert.deepEqual(isChapterReference("Psalm 151 3"), { isChapter: false });
    assert.deepEqual(isChapterReference("Psalm 23, 24"), { isChapter: false });
    assert.deepEqual(isChapterReference("Romans 14:14, 22-23"), { isChapter: false });
    assert.deepEqual(isChapterReference("John 3:16"), { isChapter: false });
    assert.deepEqual(isChapterReference("Genesis 0"), { isChapter: false });
    assert.deepEqual(isChapterReference("Genesis"), { isChapter: false });
  });

  it("routes single-chapter book chapter-1 refs through /chapters in read_bible while verse refs and get_verse use /verses", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/chapters/")) return MOCK_WLC_CHAPTER_RESPONSE;
      if (path.startsWith("/verses/")) return MOCK_WEB_VERSE_RESPONSE;
      return "NOT_FOUND";
    });
    const server = createServer(fetchApi);

    for (const [ref, expectedPrefix] of [
      ["Jude 1", "/chapters/Jude/1?"],
      ["Obadiah 1", "/chapters/Obadiah/1?"],
      ["PS2 1", "/chapters/PS2/1?"],
      ["PS2 5", "/verses/PS2%205?"],
    ] as const) {
      const before = requestedPaths.length;
      const res = await callMcpTool(server, "read_bible", { reference: ref });
      assert.equal(res.isError, undefined);
      assert.ok(
        requestedPaths[before]?.startsWith(expectedPrefix),
        `expected read_bible("${ref}") to request ${expectedPrefix}, got ${requestedPaths[before]}`
      );
    }

    const beforeGetVerse = requestedPaths.length;
    const verseRes = await callMcpTool(server, "get_verse", { reference: "Jude 1" });
    assert.equal(verseRes.isError, undefined);
    assert.equal(requestedPaths[beforeGetVerse], "/verses/Jude%201");
  });

  it("routes comma-separated chapter lists in read_bible through /verses instead of /chapters", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/verses/")) return MOCK_WEB_VERSE_RESPONSE;
      return "NOT_FOUND";
    });
    const result = await callMcpTool(createServer(fetchApi), "read_bible", {
      reference: "Psalm 23, 24",
    });
    assert.equal(result.isError, undefined);
    assert.ok(requestedPaths.some((p) => p.startsWith("/verses/")));
    assert.ok(!requestedPaths.some((p) => p.startsWith("/chapters/")));
  });
});

describe("MCP tool annotations, new tools, prompts, and resources", () => {
  it("publishes accurate readOnly/idempotent/destructive/openWorld annotations on all tools", async () => {
    const server = createBibleDataServer();
    const { tools } = await withMcpClient(server, (client) => client.listTools());
    assert.equal(tools.length, 11);

    for (const tool of tools) {
      assert.ok(tool.annotations, `expected annotations on ${tool.name}`);
      assert.equal(tool.annotations.readOnlyHint, true, `${tool.name} readOnlyHint`);
      assert.equal(tool.annotations.destructiveHint, false, `${tool.name} destructiveHint`);
      assert.equal(tool.annotations.openWorldHint, false, `${tool.name} openWorldHint`);
      assert.equal(
        tool.annotations.idempotentHint,
        tool.name !== "get_random_verse",
        `${tool.name} idempotentHint`
      );
    }
  });

  it("compare_translations uses the single batched endpoint (1 fetch for 4-6 editions) and formats available/unavailable editions cleanly", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path === "/verses/John%203%3A16?translations=bsb,web,kjv,sblgnt,tcgnt,wlc") {
        return {
          reference: "John 3:16",
          translations: [
            {
              id: "bsb",
              name: "Berean Standard Bible",
              language: "en",
              direction: "ltr",
              script: "Latn",
              versification: "english",
              available: true,
              verses: [],
              text: "For God so loved the world that He gave His one and only Son.",
            },
            {
              id: "web",
              name: "World English Bible",
              language: "en",
              direction: "ltr",
              script: "Latn",
              versification: "english",
              available: true,
              verses: [],
              text: MOCK_WEB_VERSE_RESPONSE.text,
            },
            {
              id: "kjv",
              name: "King James Version",
              language: "en",
              direction: "ltr",
              script: "Latn",
              versification: "english",
              available: true,
              verses: [],
              text: MOCK_KJV_VERSE_RESPONSE.text,
            },
            {
              id: "sblgnt",
              name: "SBL Greek New Testament",
              language: "grc",
              direction: "ltr",
              script: "Grek",
              versification: "english",
              available: true,
              verses: [],
              text: "Οὕτως γὰρ ἠγάπησεν ὁ θεὸς τὸν κόσμον",
            },
            {
              id: "tcgnt",
              name: "Text-Critical Greek New Testament",
              language: "grc",
              direction: "ltr",
              script: "Grek",
              versification: "english",
              available: true,
              verses: [],
              text: "Οὕτως γὰρ ἠγάπησεν ὁ Θεὸς τὸν κόσμον",
            },
            {
              id: "wlc",
              name: "Westminster Leningrad Codex",
              language: "he",
              direction: "rtl",
              script: "Hebr",
              versification: "wlc",
              available: false,
              verses: [],
              text: "",
              error: "John is not available in wlc",
            },
          ],
        };
      }
      return "NOT_FOUND";
    });

    const result = await callMcpTool(createServer(fetchApi), "compare_translations", {
      reference: "John 3:16",
      translations: ["BSB", "web", "kjv", "sblgnt", "tcgnt", "wlc"],
    });
    assert.equal(result.isError, undefined);
    assert.equal(requestedPaths.length, 1);
    assert.equal(
      requestedPaths[0],
      "/verses/John%203%3A16?translations=bsb,web,kjv,sblgnt,tcgnt,wlc"
    );

    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(text, /John 3:16 — Translation Comparison/);
    assert.match(text, /BSB \(Berean Standard Bible\)/);
    assert.match(text, /WEB \(World English Bible\)/);
    assert.match(text, /KJV \(King James Version\)/);
    assert.match(text, /SBLGNT \(SBL Greek New Testament\)/);
    assert.match(text, /TCGNT \(Text-Critical Greek New Testament\)/);
    assert.match(text, /WLC: Unavailable \(John is not available in wlc\)/);
  });

  it("compare_translations fails fast in 1 fetch on HTTP 400", async () => {
    // Upstream HTTP 400 (invalid reference or over-budget range) MUST fail fast in exactly 1 fetch
    const badRequestPaths: string[] = [];
    const badRequestFetchApi = createTestFetchApi(async (input) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\/v1/, "") + url.search;
      badRequestPaths.push(path);
      return new Response(
        JSON.stringify({ error: "Request exceeds maximum of 200 verses" }),
        {
          status: 400,
          headers: { "Content-Type": "application/json" },
        }
      );
    });

    const badRefResult = await callMcpTool(
      createServer(badRequestFetchApi),
      "compare_translations",
      { reference: "Psalm 1-150", translations: ["bsb", "web", "kjv", "sblgnt", "tcgnt", "wlc"] }
    );
    assert.equal(badRefResult.isError, true);
    assert.match(
      (badRefResult.content as Array<{ type: string; text: string }>)[0].text,
      /Request exceeds maximum of 200 verses/
    );
    assert.equal(badRequestPaths.length, 1);
  });

  it("compare_translations does not read a quoted reference in an HTTP 400 as an unknown edition", async () => {
    let calls = 0;
    const fetchApi = createTestFetchApi(async () => {
      calls++;
      return new Response(
        JSON.stringify({ error: 'Could not parse reference: "Translation not found: kjv"' }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    });
    const result = await callMcpTool(createServer(fetchApi), "compare_translations", {
      reference: "Translation not found: kjv",
      translations: ["bsb", "web", "kjv"],
    });
    assert.equal(result.isError, true);
    assert.equal(calls, 1);
  });

  it("compare_translations reports an answer without editions as an error", async () => {
    const fetchApi = createTestFetchApi(async () =>
      new Response(JSON.stringify({ reference: "John 3:16", verses: [] }), {
        headers: { "Content-Type": "application/json" },
      })
    );
    const result = await callMcpTool(createServer(fetchApi), "compare_translations", {
      reference: "John 3:16",
      translations: ["bsb", "web"],
    });
    assert.equal(result.isError, true);
    assert.match(
      (result.content as Array<{ type: string; text: string }>)[0].text,
      /^Error: Received an invalid response from Bible API/
    );
  });

  it("compare_translations preserves partial results when one translation ID returns 404 Translation not found", async () => {
    const requestedPaths: string[] = [];
    const fetchApi = createTestFetchApi(async (input) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\/v1/, "") + url.search;
      requestedPaths.push(path);

      if (path === "/verses/John%203%3A16?translations=bsb,web,xyz") {
        return new Response(JSON.stringify({ error: "Translation not found: xyz" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (path === "/verses/John%203%3A16?translations=bsb,web") {
        return new Response(
          JSON.stringify({
            reference: "John 3:16",
            translations: [
              {
                id: "bsb",
                name: "Berean Standard Bible",
                language: "en",
                direction: "ltr",
                script: "Latn",
                versification: "english",
                available: true,
                verses: [],
                text: "For God so loved the world that He gave His one and only Son.",
              },
              {
                id: "web",
                name: "World English Bible",
                language: "en",
                direction: "ltr",
                script: "Latn",
                versification: "english",
                available: true,
                verses: [],
                text: MOCK_WEB_VERSE_RESPONSE.text,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (path === "/verses/John%203%3A16?translations=bsb,xyz") {
        return new Response(JSON.stringify({ error: "Translation not found: xyz" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (path === "/verses/John%203%3A16?translation=bsb") {
        return new Response(
          JSON.stringify({
            ...MOCK_WEB_VERSE_RESPONSE,
            translation: { id: "bsb", name: "Berean Standard Bible", language: "en" },
            text: "For God so loved the world that He gave His one and only Son.",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    });

    const server = createServer(fetchApi);

    // 2 valid + 1 unknown -> retries batch with ["bsb", "web"] and marks XYZ unavailable
    const threeRes = await callMcpTool(server, "compare_translations", {
      reference: "John 3:16",
      translations: ["bsb", "web", "xyz"],
    });
    assert.equal(threeRes.isError, undefined);
    const threeText = (threeRes.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(threeText, /BSB \(Berean Standard Bible\)/);
    assert.match(threeText, /WEB \(World English Bible\)/);
    assert.match(threeText, /XYZ: Unavailable \(Translation not found: xyz\)/);
    assert.deepEqual(requestedPaths, [
      "/verses/John%203%3A16?translations=bsb,web,xyz",
      "/verses/John%203%3A16?translations=bsb,web",
    ]);

    // 1 valid + 1 unknown -> falls down to single-translation fetch for BSB and marks XYZ unavailable
    requestedPaths.length = 0;
    const twoRes = await callMcpTool(server, "compare_translations", {
      reference: "John 3:16",
      translations: ["bsb", "xyz"],
    });
    assert.equal(twoRes.isError, undefined);
    const twoText = (twoRes.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(twoText, /BSB \(Berean Standard Bible\)/);
    assert.match(twoText, /XYZ: Unavailable \(Translation not found: xyz\)/);
    assert.deepEqual(requestedPaths, [
      "/verses/John%203%3A16?translations=bsb,xyz",
      "/verses/John%203%3A16?translation=bsb",
    ]);
  });

  it("compare_translations rejects duplicate-only lists and errors when all translations fail without extra fan-out on 404", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi(() => "NOT_FOUND");
    const dup = await callMcpTool(createServer(fetchApi), "compare_translations", {
      reference: "John 3:16",
      translations: ["web", "WEB"],
    });
    assert.equal(dup.isError, true);
    assert.equal(requestedPaths.length, 0);

    const allFail = await callMcpTool(createServer(fetchApi), "compare_translations", {
      reference: "Hezekiah 1:1",
      translations: ["web", "kjv"],
    });
    assert.equal(allFail.isError, true);
    // Single batch 404 does not fan out into parallel retries
    assert.equal(requestedPaths.length, 1);
  });

  it("lookup_lexicon supports single ID, batch IDs with missing entries, and validation errors", async () => {
    const g25 = {
      strong: "G25",
      lemma: "ἀγαπάω",
      language: "grc",
      transliteration: "agapaō",
      pronunciation: "ag-ap-AH-o",
      partOfSpeech: "verb",
      gloss: "to love",
      definition: "to love (in a social or moral sense)",
      occurrences: 142,
      attribution: [{ name: "STEPBible TBESG" }],
    };
    const h7225 = {
      strong: "H7225",
      lemma: "רֵאשִׁית",
      language: "he",
      transliteration: "reshit",
      partOfSpeech: "noun",
      gloss: "first",
      definition: "the first, in place, time, order or rank",
      occurrences: 51,
    };

    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path === "/lexicon/G25") return g25;
      if (path.startsWith("/lexicon?ids=")) {
        return {
          entries: { G25: g25, H7225: h7225 },
          attribution: [{ name: "STEPBible Lexicons" }],
        };
      }
      return "NOT_FOUND";
    });

    const single = await callMcpTool(createServer(fetchApi), "lookup_lexicon", { id: "g25" });
    assert.equal(single.isError, undefined);
    const singleText = (single.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(singleText, /G25 — ἀγαπάω \(agapaō\)/);
    assert.match(singleText, /Gloss: to love/);
    assert.match(singleText, /Sources: STEPBible TBESG/);

    const batch = await callMcpTool(createServer(fetchApi), "lookup_lexicon", {
      ids: ["G25", "H7225", "G99999"],
    });
    assert.equal(batch.isError, undefined);
    const batchText = (batch.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(batchText, /G25 — ἀγαπάω/);
    assert.match(batchText, /H7225 — רֵאשִׁית/);
    assert.match(batchText, /Not found: G99999/);
    assert.ok(requestedPaths.some((p) => p === "/lexicon?ids=G25%2CH7225%2CG99999"));

    const empty = await callMcpTool(createServer(fetchApi), "lookup_lexicon", {});
    assert.equal(empty.isError, true);

    const missing = await callMcpTool(createServer(fetchApi), "lookup_lexicon", { id: "G99999" });
    assert.equal(missing.isError, true);
    assert.match(
      (missing.content as Array<{ type: string; text: string }>)[0].text,
      /Could not find lexicon entry: G99999/
    );
  });

  it("lookup_lexicon normalizes zero-padded IDs before deduplicating, validates invalid IDs, and enforces the 50-ID cap across combined id + ids", async () => {
    const g25 = {
      strong: "G25",
      lemma: "ἀγαπάω",
      language: "grc",
      transliteration: "agapaō",
      gloss: "to love",
    };
    const h7225 = {
      strong: "H7225",
      lemma: "רֵאשִׁית",
      language: "he",
      transliteration: "reshit",
      gloss: "first",
    };

    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path === "/lexicon/G25") return g25;
      if (path.startsWith("/lexicon?ids=")) {
        return { entries: { G25: g25, H7225: h7225 } };
      }
      return "NOT_FOUND";
    });
    const server = createServer(fetchApi);

    // ["g0025", "G25"] deduplicates to single "G25" and does not falsely report "Not found: G0025"
    const dedupSingle = await callMcpTool(server, "lookup_lexicon", {
      ids: ["g0025", "G25"],
    });
    assert.equal(dedupSingle.isError, undefined);
    const dedupText = (dedupSingle.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(dedupText, /G25 — ἀγαπάω/);
    assert.doesNotMatch(dedupText, /Not found/);
    assert.deepEqual(requestedPaths, ["/lexicon/G25"]);

    // Batch with zero-padded IDs normalizes before request, compares normalized keys cleanly,
    // and preserves caller's requested order regardless of upstream object key order
    const paddedBatch = await callMcpTool(server, "lookup_lexicon", {
      id: " h07225 ",
      ids: ["G25", "g0025"],
    });
    assert.equal(paddedBatch.isError, undefined);
    const paddedText = (paddedBatch.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(paddedText, /H7225 — רֵאשִׁית/);
    assert.match(paddedText, /G25 — ἀγαπάω/);
    assert.ok(
      paddedText.indexOf("H7225") < paddedText.indexOf("G25"),
      "expected caller's requested ID order (H7225 before G25) to be preserved"
    );
    assert.doesNotMatch(paddedText, /Not found/);
    assert.equal(requestedPaths[1], "/lexicon?ids=H7225%2CG25");

    const pathsBeforeInvalid = requestedPaths.length;

    // Invalid IDs rejected cleanly without calling upstream
    for (const args of [
      { id: "not-an-id" },
      { id: "G0" },
      { ids: ["G25", "X123"] },
      { ids: ["   "] },
    ]) {
      const invalidRes = await callMcpTool(server, "lookup_lexicon", args);
      assert.equal(invalidRes.isError, true, `expected validation error for ${JSON.stringify(args)}`);
      const text = (invalidRes.content as Array<{ type: string; text: string }>)[0].text;
      assert.match(text, /Invalid Strong's lexicon ID/);
    }

    // Combined id + 50 distinct ids = 51 unique IDs -> rejected without calling upstream
    const fiftyIds = Array.from({ length: 50 }, (_, i) => `G${i + 2}`);
    const overCap = await callMcpTool(server, "lookup_lexicon", {
      id: "G1",
      ids: fiftyIds,
    });
    assert.equal(overCap.isError, true);
    assert.match(
      (overCap.content as Array<{ type: string; text: string }>)[0].text,
      /Too many lexicon IDs \(51\)\. Maximum is 50/
    );
    assert.equal(requestedPaths.length, pathsBeforeInvalid);
  });

  it("get_chapter forwards words=1 when include_words is true and renders cross-testament navigation", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/chapters/")) {
        return {
          book: { id: "MAT", name: "Matthew", testament: "NT" as const },
          chapter: 1,
          translation: { id: "sblgnt", name: "SBL Greek New Testament", language: "grc" },
          verses: [
            {
              verse: 1,
              text: "Βίβλος γενέσεως",
              words: [
                {
                  surface: "Βίβλος",
                  lemma: "βίβλος",
                  strong: "G976",
                  morph: "N-NSF",
                  gloss: "book",
                },
              ],
            },
          ],
          verse_count: 1,
          lexicon: {
            G976: {
              strong: "G976",
              lemma: "βίβλος",
              language: "grc",
              transliteration: "biblos",
              gloss: "book, scroll",
            },
          },
          attribution: [{ name: "STEPBible TAGNT" }, { name: "SBLGNT" }],
          navigation: {
            previous: { book: "Malachi", chapter: 4, testament: "OT" as const },
            next: { book: "Matthew", chapter: 2, testament: "NT" as const },
          },
        };
      }
      return "NOT_FOUND";
    });

    const result = await callMcpTool(createServer(fetchApi), "get_chapter", {
      book: "Matthew",
      chapter: 1,
      translation: "sblgnt",
      include_words: true,
    });
    assert.equal(result.isError, undefined);
    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    assert.ok(requestedPaths.some((p) => p.includes("words=1")));
    assert.match(text, /Βίβλος \[βίβλος, G976, N-NSF\] "book"/);
    assert.match(text, /G976 βίβλος \(biblos\) — book, scroll/);
    assert.match(text, /Sources: STEPBible TAGNT; SBLGNT/);
    assert.match(text, /← Malachi 4 \[OT\] \| Matthew 2 →/);
  });

  it("search_bible supports OT,NT canonical filter and displays total_capped notice", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/search?")) {
        return {
          query: "lord",
          translation: "web",
          total: 1000,
          total_capped: true,
          results: [
            {
              reference: "Genesis 2:4",
              book: "GEN",
              book_name: "Genesis",
              chapter: 2,
              verse: 4,
              text: "Yahweh God made earth and heavens.",
            },
          ],
        };
      }
      return "NOT_FOUND";
    });

    const result = await callMcpTool(createServer(fetchApi), "search_bible", {
      query: "lord",
      testament: "ot, nt",
    });
    assert.equal(result.isError, undefined);
    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(text, /Found: 1000\+ results \(capped at 1000; showing 1\)/);
    assert.ok(requestedPaths.some((p) => p.includes("testament=OT%2CNT")));
  });

  it("list_books groups by testament, omits query param for ALL, and returns typed structuredContent", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/books")) {
        return [
          { id: "GEN", name: "Genesis", testament: "OT", chapters: 50, aliases: ["Gen"] },
          { id: "JHN", name: "John", testament: "NT", chapters: 21, aliases: ["Jn"] },
        ];
      }
      return "NOT_FOUND";
    });

    const allRes = await callMcpTool(createServer(fetchApi), "list_books", { testament: "all" });
    assert.equal(allRes.isError, undefined);
    const text = (allRes.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(text, /OLD TESTAMENT/);
    assert.match(text, /NEW TESTAMENT/);
    assert.ok(requestedPaths.includes("/books"));
    assert.deepEqual(allRes.structuredContent, {
      books: [
        { id: "GEN", name: "Genesis", testament: "OT", chapters: 50, aliases: ["Gen"] },
        { id: "JHN", name: "John", testament: "NT", chapters: 21, aliases: ["Jn"] },
      ],
    });
  });

  it("get_verse and get_chapter omit redundant structuredContent to avoid duplicating LLM context tokens", async () => {
    const server = createBibleDataServer();

    const verseRes = await callMcpTool(server, "get_verse", {
      reference: "Genesis 1:1",
      translation: "wlc",
    });
    assert.equal(verseRes.isError, undefined);
    assert.match((verseRes.content as Array<{ type: string; text: string }>)[0].text, /בְּרֵאשִׁית/);
    assert.equal(verseRes.structuredContent, undefined);

    const chapterRes = await callMcpTool(server, "get_chapter", {
      book: "Genesis",
      chapter: 1,
      translation: "wlc",
    });
    assert.equal(chapterRes.isError, undefined);
    assert.match((chapterRes.content as Array<{ type: string; text: string }>)[0].text, /Genesis 1/);
    assert.equal(chapterRes.structuredContent, undefined);
  });

  it("renders all three MCP prompts and serves the self-contained Bible Reader UI resource without unpkg.com", async () => {
    const server = createBibleDataServer();
    await withMcpClient(server, async (client) => {
      const daily = await client.getPrompt({
        name: "daily-verse",
        arguments: { testament: "nt", translation: "bsb" },
      });
      assert.match(
        (daily.messages[0].content as { text: string }).text,
        /from the New Testament in BSB/
      );

      const study = await client.getPrompt({
        name: "study-passage",
        arguments: { reference: "Romans 8:28-39", translation: "sblgnt" },
      });
      assert.match(
        (study.messages[0].content as { text: string }).text,
        /study Romans 8:28-39 in SBLGNT/
      );

      const topical = await client.getPrompt({
        name: "topical-search",
        arguments: { topic: "grace", testament: "ot", translation: "wlc" },
      });
      assert.match(
        (topical.messages[0].content as { text: string }).text,
        /about "grace" in the Old Testament using the WLC translation/
      );

      const resource = await client.readResource({ uri: "ui://bible/reader.html" });
      assert.equal(resource.contents.length, 1);
      const readerContent = resource.contents[0] as {
        text: string;
        _meta?: { ui?: { csp?: { resourceDomains?: string[] }; permissions?: { clipboardWrite?: object } } };
      };
      assert.match(readerContent.text, /<!DOCTYPE html>/i);
      assert.doesNotMatch(readerContent.text, /unpkg\.com/i);
      assert.ok(
        !(readerContent._meta?.ui?.csp?.resourceDomains ?? []).some((d) => d.includes("unpkg.com")),
        "expected unpkg.com removed from Bible Reader CSP"
      );
      assert.deepEqual(readerContent._meta?.ui?.permissions, { clipboardWrite: {} });
    });
  });
});
for (const empty of [true, false]) {
  it("returns ranked references, empty=" + empty, async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi(() => ({
      reference: "John 3:16", translation: "web", has_more: !empty,
      references: empty ? [] : [{ reference: "Romans 5:8", text: "God demonstrates" }],
    }));
    const result = await callMcpTool(createServer(fetchApi), "get_cross_references", {
      reference: "John 3:16", limit: 5,
    });
    assert.equal(requestedPaths[0], "/cross-references/John%203%3A16?limit=5");
    assert.match(JSON.stringify(result.content), empty ? /No cross-references/ : /Romans 5:8.*God demonstrates.*More related/);
  });
}

describe("get_cross_references parity (pagination, fallback, WLC versification)", () => {
  it("forwards offset, numbers ranks from offset+1, and tells caller the exact next offset", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi(() => ({
      reference: "John 3:16",
      translation: "bsb",
      limit: 2,
      offset: 10,
      has_more: true,
      references: [
        {
          reference: "Romans 5:8",
          text: "But God proves His love for us...",
          text_translation: "bsb",
          preview_truncated: false,
        },
        {
          reference: "1 John 4:9-12",
          text: "This is how God's love was revealed",
          text_translation: "bsb",
          preview_truncated: true,
        },
      ],
    }));

    const result = await callMcpTool(createServer(fetchApi), "get_cross_references", {
      reference: "John 3:16",
      translation: "bsb",
      limit: 2,
      offset: 10,
    });

    assert.equal(result.isError, undefined);
    assert.deepEqual(requestedPaths, [
      "/cross-references/John%203%3A16?translation=bsb&limit=2&offset=10",
    ]);

    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(text, /11\. \*\*Romans 5:8\*\* — But God proves/);
    assert.doesNotMatch(text, /\[BSB\]/);
    assert.match(text, /12\. \*\*1 John 4:9-12\*\* — This is how God's love was revealed…/);
    assert.match(text, /use `offset: 12` for more/);
  });

  it("says that Septuagint previews carry English numbers", async () => {
    const { fetchApi } = createRouteMockFetchApi((path) => {
      const translation = new URLSearchParams(path.split("?")[1]).get("translation")!;
      return {
        reference: "John 10:11",
        translation,
        has_more: false,
        references: [
          { reference: "Psalms 23:1", text: "The Lord tends me", text_translation: translation, preview_truncated: false },
        ],
      };
    });
    const textFor = async (translation: string) => {
      const result = await callMcpTool(createServer(fetchApi), "get_cross_references", {
        reference: "John 10:11",
        translation,
      });
      return (result.content as Array<{ type: string; text: string }>)[0].text;
    };
    assert.match(await textFor("brenton"), /References use English numbering/);
    assert.match(await textFor("lxx"), /References use English numbering/);
    assert.doesNotMatch(await textFor("bsb"), /References use English numbering/);
  });

  it("notes the pagination cap when nextOffset exceeds 100 and reports empty high-offset pages", async () => {
    const { fetchApi } = createRouteMockFetchApi((path) => {
      if (path.includes("offset=100")) {
        return {
          reference: "John 3:16",
          translation: "web",
          limit: 10,
          offset: 100,
          has_more: true,
          references: [
            { reference: "Romans 5:8", text: "God demonstrates", text_translation: "web", preview_truncated: false },
          ],
        };
      }
      return {
        reference: "John 3:16",
        translation: "web",
        limit: 10,
        offset: 50,
        has_more: false,
        references: [],
      };
    });

    const capped = await callMcpTool(createServer(fetchApi), "get_cross_references", {
      reference: "John 3:16",
      offset: 100,
    });
    const cappedText = (capped.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(cappedText, /101\. \*\*Romans 5:8\*\*/);
    assert.match(cappedText, /maximum offset is 100/);

    const emptyPage = await callMcpTool(createServer(fetchApi), "get_cross_references", {
      reference: "John 3:16",
      offset: 50,
    });
    const emptyText = (emptyPage.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(emptyText, /No cross-references recorded at offset 50\./);
  });

  it("auto-appends fallback=bsb for single-testament editions and displays fallback translation badges", async () => {
    for (const edition of ["wlc", "sblgnt", "tcgnt"] as const) {
      const { fetchApi, requestedPaths } = createRouteMockFetchApi(() => ({
        reference: "John 3:16",
        translation: edition,
        limit: 10,
        offset: 0,
        has_more: false,
        references: [
          {
            reference: "Genesis 22:2",
            text: "Take your son, your only son Isaac...",
            text_translation: "bsb",
            preview_truncated: false,
          },
          {
            reference: "Romans 5:8",
            text: "συνίστησιν δὲ τὴν ἑαυτοῦ ἀγάπην",
            text_translation: edition,
            preview_truncated: false,
          },
        ],
      }));

      const result = await callMcpTool(createServer(fetchApi), "get_cross_references", {
        reference: "John 3:16",
        translation: edition,
      });

      assert.equal(result.isError, undefined);
      const targetSuffix = edition === "wlc" ? "&target_versification=wlc" : "";
      assert.deepEqual(requestedPaths, [
        `/cross-references/John%203%3A16?translation=${edition}&fallback=bsb${targetSuffix}`,
      ]);
      const text = (result.content as Array<{ type: string; text: string }>)[0].text;
      assert.match(text, /1\. \*\*Genesis 22:2\*\* \[BSB\] — Take your son/);
      assert.match(text, /2\. \*\*Romans 5:8\*\* — συνίστησιν/);
      assert.doesNotMatch(text, new RegExp(`\\[${edition.toUpperCase()}\\]`));
    }
  });

  it("renders WLC target versification annotations, ref_versification=wlc, and superscription notices", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.includes("51%3A1")) {
        return {
          reference: "Psalms 51:1",
          translation: "wlc",
          limit: 10,
          offset: 0,
          has_more: false,
          numbering_differs: true,
          references: [],
        };
      }
      return {
        reference: "Psalms 51:3",
        translation: "wlc",
        limit: 10,
        offset: 0,
        has_more: false,
        english_chapter: 51,
        english_verse: 1,
        references: [
          {
            reference: "Psalms 3:1",
            text: "מָֽה־רַבּ֣וּ צָרָ֑י",
            text_translation: "wlc",
            preview_truncated: false,
            wlc_chapter: 3,
            wlc_verse_start: 2,
            wlc_verse_end: 2,
          },
          {
            reference: "Joel 2:28-29",
            text: "וְהָיָ֣ה אַֽחֲרֵי־כֵ֗ן",
            text_translation: "wlc",
            preview_truncated: false,
            wlc_chapter: 3,
            wlc_verse_start: 1,
            wlc_verse_end: 2,
          },
          {
            reference: "Exodus 8:4-5",
            text: "וּבְכָל־עֲבָדֶיךָ",
            text_translation: "wlc",
            preview_truncated: false,
            wlc_chapter: 7,
            wlc_chapter_end: 8,
            wlc_verse_start: 29,
            wlc_verse_end: 1,
          },
        ],
      };
    });

    const mapped = await callMcpTool(createServer(fetchApi), "get_cross_references", {
      reference: "Psalms 51:3",
      translation: "wlc",
      ref_versification: "wlc",
    });
    assert.equal(mapped.isError, undefined);
    assert.equal(
      requestedPaths[0],
      "/cross-references/Psalms%2051%3A3?translation=wlc&fallback=bsb&target_versification=wlc&ref_versification=wlc"
    );
    const mappedText = (mapped.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(mappedText, /### Psalms 51:3 \(English 51:1\) · WLC/);
    assert.match(mappedText, /1\. \*\*Psalms 3:1\*\* \(WLC 3:2\) —/);
    assert.match(mappedText, /2\. \*\*Joel 2:28-29\*\* \(WLC 3:1-2\) —/);
    assert.match(mappedText, /3\. \*\*Exodus 8:4-5\*\* \(WLC 7:29-8:1\) —/);

    const superscription = await callMcpTool(createServer(fetchApi), "get_cross_references", {
      reference: "Psalms 51:1",
      translation: "wlc",
      ref_versification: "wlc",
    });
    assert.equal(superscription.isError, undefined);
    const superText = (superscription.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(superText, /Hebrew superscription/);
  });

  it("rejects out-of-range offset, limit, and invalid ref_versification without calling upstream", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi(() => ({
      reference: "John 3:16",
      translation: "web",
      has_more: false,
      references: [],
    }));
    const server = createServer(fetchApi);

    for (const args of [
      { reference: "John 3:16", offset: -1 },
      { reference: "John 3:16", offset: 101 },
      { reference: "John 3:16", limit: 0 },
      { reference: "John 3:16", limit: 26 },
      { reference: "John 3:16", ref_versification: "lxx" },
    ]) {
      const res = await callMcpTool(server, "get_cross_references", args);
      assert.equal(res.isError, true, `expected validation error for ${JSON.stringify(args)}`);
    }

    assert.equal(requestedPaths.length, 0);
  });
});

describe("find_word_occurrences", () => {
  const MOCK_G25_OCCURRENCES = {
    entry: {
      strong: "G25",
      lemma: "ἀγαπάω",
      language: "grc",
      transliteration: "agapaō",
      gloss: "to love",
    },
    source: "sblgnt" as const,
    translation: "bsb",
    totalVerses: 135,
    totalOccurrences: 143,
    highFrequency: false,
    bookFilter: null as string | null,
    filteredVerses: 135,
    limit: 20,
    offset: 0,
    books: [
      { bookId: "MAT", bookName: "Matthew", verseCount: 8, occurrenceCount: 8 },
      { bookId: "JHN", bookName: "John", verseCount: 28, occurrenceCount: 37 },
      { bookId: "1JN", bookName: "1 John", verseCount: 22, occurrenceCount: 28 },
      { bookId: "LUK", bookName: "Luke", verseCount: 11, occurrenceCount: 13 },
      { bookId: "EPH", bookName: "Ephesians", verseCount: 9, occurrenceCount: 10 },
      { bookId: "ROM", bookName: "Romans", verseCount: 8, occurrenceCount: 9 },
      { bookId: "1CO", bookName: "1 Corinthians", verseCount: 5, occurrenceCount: 5 },
      { bookId: "2CO", bookName: "2 Corinthians", verseCount: 5, occurrenceCount: 5 },
      { bookId: "MRK", bookName: "Mark", verseCount: 5, occurrenceCount: 5 },
      { bookId: "REV", bookName: "Revelation", verseCount: 4, occurrenceCount: 4 },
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
      {
        bookId: "1JN",
        bookName: "1 John",
        chapter: 4,
        verse: 8,
        sourceChapter: 4,
        sourceVerse: 8,
        text: "Whoever does not love does not know God, because God is love.",
        gloss: "loves",
        matchCount: 2,
      },
    ],
    attribution: "STEPBible TAGNT (CC BY 4.0) · SBLGNT (CC BY 4.0) · BSB",
  };

  it("renders lemma, transliteration, gloss, totals, top books, occurrences, pagination, and attribution", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/lexicon/G25/occurrences")) {
        return MOCK_G25_OCCURRENCES;
      }
      return "NOT_FOUND";
    });

    const result = await callMcpTool(createServer(fetchApi), "find_word_occurrences", {
      id: "g0025",
    });

    assert.equal(result.isError, undefined);
    assert.deepEqual(requestedPaths, [
      "/lexicon/G25/occurrences?translation=bsb&limit=20",
    ]);

    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(text, /^### G25 — ἀγαπάω \(agapaō\)/);
    assert.match(text, /\*\*Gloss:\*\* to love · \*\*Source:\*\* SBLGNT · \*\*Translation:\*\* BSB/);
    assert.match(text, /\*\*Occurrences:\*\* 143 occurrences across 135 verses/);
    // Top books sorted by occurrenceCount desc and capped at 8 with overflow count
    assert.match(text, /\*\*Top books:\*\* John \(37×, 28 verses\), 1 John \(28×, 22 verses\).*\(\+2 more\)/);
    assert.doesNotMatch(text, /High-frequency word/);
    assert.match(text, /1\. \*\*John 3:16\*\* — For God so loved the world.*_\(gloss: "loved"\)_/);
    assert.match(text, /2\. \*\*1 John 4:8\*\* — Whoever does not love.*_\(gloss: "loves"; 2×\)_/);
    assert.match(text, /Showing 1–2 of 135 verses \(use `offset: 2` for more\)/);
    assert.match(text, /STEPBible TAGNT \(CC BY 4\.0\)/);
  });

  it("supports book filtering and suppresses high-frequency guidance when bookFilter is active", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/lexicon/G2316/occurrences")) {
        return {
          ...MOCK_G25_OCCURRENCES,
          entry: {
            strong: "G2316",
            lemma: "θεός",
            language: "grc",
            transliteration: "theos",
            gloss: "God",
          },
          source: "tcgnt" as const,
          translation: "kjv",
          totalVerses: 1115,
          totalOccurrences: 1317,
          highFrequency: true,
          bookFilter: "JHN",
          filteredVerses: 73,
          limit: 10,
          offset: 20,
          books: [
            { bookId: "ACT", bookName: "Acts", verseCount: 149, occurrenceCount: 166 },
            { bookId: "JHN", bookName: "John", verseCount: 73, occurrenceCount: 83 },
          ],
          occurrences: [MOCK_G25_OCCURRENCES.occurrences[0]],
        };
      }
      return "NOT_FOUND";
    });

    const result = await callMcpTool(createServer(fetchApi), "find_word_occurrences", {
      id: "G2316",
      book: " John ",
      translation: "KJV",
      source: "TCGNT",
      limit: 10,
      offset: 20,
    });

    assert.equal(result.isError, undefined);
    assert.deepEqual(requestedPaths, [
      "/lexicon/G2316/occurrences?translation=kjv&source=tcgnt&book=John&limit=10&offset=20",
    ]);

    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(text, /\*\*Gloss:\*\* God · \*\*Source:\*\* TCGNT · \*\*Translation:\*\* KJV/);
    assert.match(text, /\*\*Filtered to John:\*\* 83 occurrences across 73 verses/);
    assert.doesNotMatch(text, /High-frequency word/);
    assert.match(text, /21\. \*\*John 3:16\*\*/);
    assert.match(text, /Showing 21–21 of 73 verses \(use `offset: 21` for more\)/);
  });

  it("displays high-frequency guidance when highFrequency is true and no book filter is applied", async () => {
    const { fetchApi } = createRouteMockFetchApi(() => ({
      ...MOCK_G25_OCCURRENCES,
      entry: {
        strong: "G2316",
        lemma: "θεός",
        language: "grc",
        transliteration: "theos",
        gloss: "God",
      },
      totalVerses: 1115,
      totalOccurrences: 1317,
      highFrequency: true,
      bookFilter: null,
      filteredVerses: 1115,
      books: [
        { bookId: "ACT", bookName: "Acts", verseCount: 149, occurrenceCount: 166 },
        { bookId: "ROM", bookName: "Romans", verseCount: 130, occurrenceCount: 153 },
      ],
      occurrences: [MOCK_G25_OCCURRENCES.occurrences[0]],
    }));

    const result = await callMcpTool(createServer(fetchApi), "find_word_occurrences", {
      id: "G2316",
    });

    assert.equal(result.isError, undefined);
    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(text, /> \*\*Note:\*\* High-frequency word \(1317 occurrences across 1115 verses\)\. Pass `book` \(e\.g\., `book: "Acts"`\) to narrow results to a specific book\./);
  });

  it("only suggests a next page that the tool accepts", async () => {
    const pages = [
      { offset: 940, limit: 20, hint: "`offset: 960` for more" },
      { offset: 960, limit: 20, hint: "`offset: 975, limit: 25` for the last page" },
      { offset: 920, limit: 50, hint: "`offset: 970, limit: 30` for the last page" },
      { offset: 975, limit: 25, hint: "pagination window capped at 1000" },
    ];
    const { fetchApi } = createRouteMockFetchApi((path) => {
      const params = new URLSearchParams(path.split("?")[1]);
      const limit = Number(params.get("limit"));
      return {
        ...MOCK_G25_OCCURRENCES,
        totalVerses: 1115,
        limit,
        offset: Number(params.get("offset")),
        occurrences: Array(limit).fill(MOCK_G25_OCCURRENCES.occurrences[0]),
      };
    });
    const server = createServer(fetchApi);
    for (const { offset, limit, hint } of pages) {
      const result = await callMcpTool(server, "find_word_occurrences", { id: "G2316", offset, limit });
      const text = (result.content as Array<{ type: string; text: string }>)[0].text;
      assert.ok(text.includes(hint), text.split("\n").at(-3));
      const next = /`offset: (\d+)(?:, limit: (\d+))?`/.exec(text);
      if (!next) continue;
      const accepted = await callMcpTool(server, "find_word_occurrences", {
        id: "G2316",
        offset: Number(next[1]),
        limit: Number(next[2] ?? limit),
      });
      assert.equal(accepted.isError, undefined);
    }
  });

  it("does not call a verse the Septuagint leaves out a Hebrew superscription", async () => {
    const { fetchApi } = createRouteMockFetchApi((path) => ({
      ...MOCK_G25_OCCURRENCES,
      source: "wlc" as const,
      translation: new URLSearchParams(path.split("?")[1]).get("translation")!,
      occurrences: [
        {
          bookId: "EXO", bookName: "Exodus", chapter: 36, verse: 1, sourceChapter: 36, sourceVerse: 10,
          text: "", gloss: "", matchCount: 1, unmapped: true as const,
        },
        {
          bookId: "PSA", bookName: "Psalms", chapter: 3, verse: 1, sourceChapter: 3, sourceVerse: 1,
          text: "", gloss: "", matchCount: 1, unmapped: true as const,
        },
      ],
    }));
    const line = async (translation: string, rank = 1) => {
      const result = await callMcpTool(createServer(fetchApi), "find_word_occurrences", { id: "H1", translation });
      const text = (result.content as Array<{ type: string; text: string }>)[0].text;
      return text.split("\n").find((entry) => entry.startsWith(`${rank}. `));
    };
    assert.match((await line("brenton", 2)) ?? "", /Hebrew superscription \(no matching Septuagint verse\)/);
    assert.equal(await line("brenton"), "1. **Exodus 36:10** (WLC 36:10) — No matching verse in this Septuagint edition");
    assert.match((await line("bsb")) ?? "", /Hebrew superscription \(no matching English verse\)/);
  });

  it("notes source versification differences for Hebrew WLC occurrences and handles empty results", async () => {
    const { fetchApi } = createRouteMockFetchApi((path) => {
      if (path.includes("book=Obadiah")) {
        return {
          entry: { strong: "H7225", lemma: "רֵאשִׁית", language: "he", transliteration: "reshit", gloss: "beginning" },
          source: "wlc",
          translation: "bsb",
          totalVerses: 50,
          totalOccurrences: 51,
          highFrequency: false,
          bookFilter: "Obadiah",
          filteredVerses: 0,
          limit: 20,
          offset: 0,
          books: [{ bookId: "GEN", bookName: "Genesis", verseCount: 1, occurrenceCount: 1 }],
          occurrences: [],
          attribution: "OSHB (CC BY 4.0)",
        };
      }
      return {
        entry: { strong: "H7225", lemma: "רֵאשִׁית", language: "he", transliteration: "reshit", gloss: "beginning" },
        source: "wlc",
        translation: "web",
        totalVerses: 1,
        totalOccurrences: 1,
        highFrequency: false,
        bookFilter: null,
        filteredVerses: 1,
        limit: 20,
        offset: 0,
        books: [{ bookId: "PSA", bookName: "Psalms", verseCount: 1, occurrenceCount: 1 }],
        occurrences: [
          {
            bookId: "PSA",
            bookName: "Psalms",
            chapter: 51,
            verse: 1,
            sourceChapter: 51,
            sourceVerse: 3,
            text: "Have mercy on me, God, according to your loving kindness.",
            gloss: "first",
            matchCount: 1,
          },
        ],
        attribution: "OSHB (CC BY 4.0)",
      };
    });

    const versRes = await callMcpTool(createServer(fetchApi), "find_word_occurrences", {
      id: "H7225",
      source: "wlc",
      translation: "web",
    });
    assert.equal(versRes.isError, undefined);
    const versText = (versRes.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(versText, /1\. \*\*Psalms 51:1\*\* \(WLC 51:3\) — Have mercy on me/);
    assert.match(versText, /Showing 1–1 of 1 verse$/m);

    const emptyRes = await callMcpTool(createServer(fetchApi), "find_word_occurrences", {
      id: "H7225",
      book: "Obadiah",
    });
    assert.equal(emptyRes.isError, undefined);
    const emptyText = (emptyRes.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(emptyText, /No occurrences found in Obadiah\./);
    assert.match(emptyText, /Showing 0 of 0 verses/);
  });

  it("rejects invalid Strong's IDs, out-of-range pagination, and offset + limit > 1000 without calling upstream", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi(() => MOCK_G25_OCCURRENCES);
    const server = createServer(fetchApi);

    // Invalid Strong's IDs
    for (const badId of ["   ", "not-a-strong", "X123", "G0", "G25A"]) {
      const res = await callMcpTool(server, "find_word_occurrences", { id: badId });
      assert.equal(res.isError, true, `expected error for id="${badId}"`);
      const text = (res.content as Array<{ type: string; text: string }>)[0].text;
      assert.match(text, /Invalid Strong's lexicon ID/);
    }

    // Zod schema rejections (empty id, invalid source, limit 0 / 51, offset -1 / 976)
    const invalidInputs: Array<Record<string, unknown>> = [
      { id: "" },
      { id: "G25", source: "kjv" },
      { id: "G25", limit: 0 },
      { id: "G25", limit: 51 },
      { id: "G25", offset: -1 },
      { id: "G25", offset: 976 },
    ];
    for (const args of invalidInputs) {
      const res = await callMcpTool(server, "find_word_occurrences", args);
      assert.equal(res.isError, true, `expected schema error for ${JSON.stringify(args)}`);
    }

    // Window overflow: offset + limit > 1000
    const windowOver = await callMcpTool(server, "find_word_occurrences", {
      id: "G25",
      offset: 960,
      limit: 50,
    });
    assert.equal(windowOver.isError, true);
    assert.match(
      (windowOver.content as Array<{ type: string; text: string }>)[0].text,
      /offset \+ limit must not exceed 1000/
    );

    assert.equal(requestedPaths.length, 0);

    // Boundary: offset 975 + limit 25 === 1000 is allowed
    const atBoundary = await callMcpTool(server, "find_word_occurrences", {
      id: "G25",
      offset: 975,
      limit: 25,
    });
    assert.equal(atBoundary.isError, undefined);
    assert.equal(requestedPaths.length, 1);
  });

  it("handles 404 not-found and specific API error responses cleanly", async () => {
    const { fetchApi } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/lexicon/G99999/occurrences")) {
        return "NOT_FOUND";
      }
      if (path.startsWith("/lexicon/G25/occurrences") && path.includes("book=FakeBook")) {
        return { error: "Unknown book: FakeBook" };
      }
      return "NOT_FOUND";
    });

    const missing = await callMcpTool(createServer(fetchApi), "find_word_occurrences", {
      id: "G99999",
    });
    assert.equal(missing.isError, true);
    assert.match(
      (missing.content as Array<{ type: string; text: string }>)[0].text,
      /Could not find lexicon entry: G99999/
    );

    const unknownBook = await callMcpTool(createServer(fetchApi), "find_word_occurrences", {
      id: "G25",
      book: "FakeBook",
    });
    assert.equal(unknownBook.isError, true);
    assert.match(
      (unknownBook.content as Array<{ type: string; text: string }>)[0].text,
      /Unknown book: FakeBook/
    );
  });

  it("handles window-capped pagination footer and empty high-offset pages", async () => {
    const { fetchApi } = createRouteMockFetchApi((path) => {
      if (path.includes("offset=975")) {
        return {
          ...MOCK_G25_OCCURRENCES,
          totalVerses: 1115,
          totalOccurrences: 1317,
          highFrequency: true,
          bookFilter: null,
          filteredVerses: 1115,
          limit: 25,
          offset: 975,
          occurrences: Array.from({ length: 25 }, () => MOCK_G25_OCCURRENCES.occurrences[0]),
        };
      }
      return {
        ...MOCK_G25_OCCURRENCES,
        totalVerses: 135,
        totalOccurrences: 143,
        filteredVerses: 135,
        limit: 20,
        offset: 200,
        occurrences: [],
      };
    });

    const capped = await callMcpTool(createServer(fetchApi), "find_word_occurrences", {
      id: "G25",
      offset: 975,
      limit: 25,
    });
    assert.equal(capped.isError, undefined);
    const cappedText = (capped.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(cappedText, /Showing 976–1000 of 1115 verses \(pagination window capped at 1000; pass `book` to narrow results\)/);

    const highOffset = await callMcpTool(createServer(fetchApi), "find_word_occurrences", {
      id: "G25",
      offset: 200,
    });
    assert.equal(highOffset.isError, undefined);
    const highOffsetText = (highOffset.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(highOffsetText, /No occurrences on this page \(offset 200 exceeds 135 matching verses\)\./);
    assert.match(highOffsetText, /Showing 0 of 135 verses/);
  });
});

describe("Tracks 1 & 2: Footnotes, BSB aligned words, and new editions (msb, brenton, lxx)", () => {
  const BSB_ALIGNED_WORDS = [
    {
      surface: "In the beginning",
      start: 0,
      end: 16,
      original: "בְּרֵאשִׁ֖ית",
      translit: "bə·rê·šîṯ",
      strong: "H7225",
      morph: "Prep-b | N-fs",
    },
    {
      surface: "God",
      start: 17,
      end: 20,
      original: "אֱלֹהִ֑ים",
      translit: "’ĕ·lō·hîm",
      strong: "H430",
      morph: "N-mp",
    },
    {
      surface: "shall not perish",
      start: 21,
      end: 37,
      original: "ἀπόληται",
      translit: "apolētai",
      strong: "G622",
      morph: "V-ASM-3S",
      parts: [
        {
          surface: "μὴ",
          original: "μὴ",
          translit: "mē",
          strong: "G3361",
          morph: "Adv",
        },
        {
          surface: "ἀπόληται",
          original: "ἀπόληται",
          translit: "apolētai",
          strong: "G622",
          morph: "V-ASM-3S",
        },
      ],
    },
    {
      surface: "of silver",
      start: 38,
      end: 47,
    },
  ];

  const BSB_NOTE_FOOTNOTES = [
    {
      index: 0,
      kind: "note" as const,
      offset: 16,
      text: "Or When God began to create; see John 1:1.",
      refs: [{ label: "John 1:1", target: "JHN 1:1" }],
    },
  ];

  const SBLGNT_APPARATUS_FOOTNOTES = [
    {
      index: 0,
      kind: "apparatus" as const,
      offset: 12,
      text: "WH Treg NIV ] RP adds τῆς",
    },
  ];

  it("get_verse supports include_footnotes (note and apparatus) and omits Footnotes when false or empty", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path === "/verses/Genesis%201%3A1?translation=bsb&footnotes=1") {
        return {
          reference: "Genesis 1:1",
          translation: { id: "bsb", name: "Berean Standard Bible", language: "en" },
          verses: [
            {
              book: "GEN",
              book_name: "Genesis",
              chapter: 1,
              verse: 1,
              text: "In the beginning God created the heavens and the earth.",
              footnotes: BSB_NOTE_FOOTNOTES,
            },
          ],
          text: "In the beginning God created the heavens and the earth.",
        };
      }
      if (path === "/verses/Genesis%201%3A1?translation=bsb") {
        return {
          reference: "Genesis 1:1",
          translation: { id: "bsb", name: "Berean Standard Bible", language: "en" },
          verses: [
            {
              book: "GEN",
              book_name: "Genesis",
              chapter: 1,
              verse: 1,
              text: "In the beginning God created the heavens and the earth.",
            },
          ],
          text: "In the beginning God created the heavens and the earth.",
        };
      }
      if (path === "/verses/Matthew%201%3A1?translation=sblgnt&footnotes=1") {
        return {
          reference: "Matthew 1:1",
          translation: { id: "sblgnt", name: "SBL Greek New Testament", language: "grc" },
          verses: [
            {
              book: "MAT",
              book_name: "Matthew",
              chapter: 1,
              verse: 1,
              text: "Βίβλος γενέσεως Ἰησοῦ Χριστοῦ",
              footnotes: SBLGNT_APPARATUS_FOOTNOTES,
            },
          ],
          text: "Βίβλος γενέσεως Ἰησοῦ Χριστοῦ",
        };
      }
      if (path === "/verses/Genesis%201%3A2?translation=msb&footnotes=1") {
        return {
          reference: "Genesis 1:2",
          translation: { id: "msb", name: "Majority Standard Bible", language: "en" },
          verses: [
            {
              book: "GEN",
              book_name: "Genesis",
              chapter: 1,
              verse: 2,
              text: "Now the earth was formless and void.",
            },
          ],
          text: "Now the earth was formless and void.",
        };
      }
      return "NOT_FOUND";
    });
    const server = createServer(fetchApi);

    // Default / include_footnotes: false omits footnotes=1 and Footnotes section
    const plain = await callMcpTool(server, "get_verse", {
      reference: "Genesis 1:1",
      translation: "bsb",
      include_footnotes: false,
    });
    assert.equal(plain.isError, undefined);
    assert.equal(plain.structuredContent, undefined);
    assert.equal(requestedPaths[0], "/verses/Genesis%201%3A1?translation=bsb");
    const plainText = (plain.content as Array<{ type: string; text: string }>)[0].text;
    assert.doesNotMatch(plainText, /Footnotes:/);

    // Translator note with structured refs
    const noteRes = await callMcpTool(server, "get_verse", {
      reference: "Genesis 1:1",
      translation: "bsb",
      include_footnotes: true,
    });
    assert.equal(noteRes.isError, undefined);
    assert.equal(noteRes.structuredContent, undefined);
    const noteText = (noteRes.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(noteText, /Footnotes:/);
    assert.match(
      noteText,
      /• Genesis 1:1 \[note\]: Or When God began to create; see John 1:1\. \(Refs: John 1:1 \[JHN 1:1\]\)/
    );

    // Greek critical apparatus note
    const apparatusRes = await callMcpTool(server, "get_verse", {
      reference: "Matthew 1:1",
      translation: "sblgnt",
      include_footnotes: true,
    });
    assert.equal(apparatusRes.isError, undefined);
    const apparatusText = (apparatusRes.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(apparatusText, /Footnotes:/);
    assert.match(apparatusText, /• Matthew 1:1 \[apparatus\]: WH Treg NIV \] RP adds τῆς/);

    // Edition/verse with no footnotes omits Footnotes section even when requested
    const emptyRes = await callMcpTool(server, "get_verse", {
      reference: "Genesis 1:2",
      translation: "msb",
      include_footnotes: true,
    });
    assert.equal(emptyRes.isError, undefined);
    const emptyText = (emptyRes.content as Array<{ type: string; text: string }>)[0].text;
    assert.doesNotMatch(emptyText, /Footnotes:/);
  });

  it("get_chapter supports include_footnotes (note and apparatus) and omits Footnotes when false or empty", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path === "/chapters/Genesis/1?translation=bsb&footnotes=1") {
        return {
          book: { id: "GEN", name: "Genesis", testament: "OT" as const },
          chapter: 1,
          translation: { id: "bsb", name: "Berean Standard Bible", language: "en" },
          verses: [
            {
              verse: 1,
              text: "In the beginning God created the heavens and the earth.",
              footnotes: BSB_NOTE_FOOTNOTES,
            },
            {
              verse: 2,
              text: "Now the earth was formless and void.",
              footnotes: SBLGNT_APPARATUS_FOOTNOTES,
            },
          ],
          verse_count: 2,
          navigation: {
            previous: null,
            next: { book: "Genesis", chapter: 2, testament: "OT" as const },
          },
        };
      }
      if (path === "/chapters/Genesis/1?translation=bsb") {
        return {
          book: { id: "GEN", name: "Genesis", testament: "OT" as const },
          chapter: 1,
          translation: { id: "bsb", name: "Berean Standard Bible", language: "en" },
          verses: [
            {
              verse: 1,
              text: "In the beginning God created the heavens and the earth.",
            },
          ],
          verse_count: 1,
          navigation: {
            previous: null,
            next: { book: "Genesis", chapter: 2, testament: "OT" as const },
          },
        };
      }
      return "NOT_FOUND";
    });
    const server = createServer(fetchApi);

    const plain = await callMcpTool(server, "get_chapter", {
      book: "Genesis",
      chapter: 1,
      translation: "bsb",
      include_footnotes: false,
    });
    assert.equal(plain.isError, undefined);
    assert.equal(plain.structuredContent, undefined);
    assert.equal(requestedPaths[0], "/chapters/Genesis/1?translation=bsb");
    assert.doesNotMatch(
      (plain.content as Array<{ type: string; text: string }>)[0].text,
      /Footnotes:/
    );

    const withFn = await callMcpTool(server, "get_chapter", {
      book: "Genesis",
      chapter: 1,
      translation: "bsb",
      include_footnotes: true,
    });
    assert.equal(withFn.isError, undefined);
    assert.equal(withFn.structuredContent, undefined);
    const text = (withFn.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(text, /Footnotes:/);
    assert.match(
      text,
      /• v\.1 \[note\]: Or When God began to create; see John 1:1\. \(Refs: John 1:1 \[JHN 1:1\]\)/
    );
    assert.match(text, /• v\.2 \[apparatus\]: WH Treg NIV \] RP adds τῆς/);
  });

  it("get_verse and get_chapter format BSB aligned English words (original, translit, strong, morph, parts) without duplicating structuredContent", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path === "/verses/Genesis%201%3A1?translation=bsb&words=1") {
        return {
          reference: "Genesis 1:1",
          translation: { id: "bsb", name: "Berean Standard Bible", language: "en" },
          verses: [
            {
              book: "GEN",
              book_name: "Genesis",
              chapter: 1,
              verse: 1,
              text: "In the beginning God created the heavens and the earth.",
              words: BSB_ALIGNED_WORDS,
            },
          ],
          text: "In the beginning God created the heavens and the earth.",
          lexicon: {
            H7225: {
              strong: "H7225",
              lemma: "רֵאשִׁית",
              language: "he",
              transliteration: "reshit",
              gloss: "beginning, first",
            },
          },
          attribution: [{ name: "Berean Standard Bible Translation Tables" }],
        };
      }
      if (path === "/chapters/Genesis/1?translation=bsb&words=1&footnotes=1") {
        return {
          book: { id: "GEN", name: "Genesis", testament: "OT" as const },
          chapter: 1,
          translation: { id: "bsb", name: "Berean Standard Bible", language: "en" },
          verses: [
            {
              verse: 1,
              text: "In the beginning God created the heavens and the earth.",
              words: BSB_ALIGNED_WORDS,
              footnotes: BSB_NOTE_FOOTNOTES,
            },
          ],
          verse_count: 1,
          lexicon: {
            H7225: {
              strong: "H7225",
              lemma: "רֵאשִׁית",
              language: "he",
              transliteration: "reshit",
              gloss: "beginning, first",
            },
          },
          attribution: [{ name: "Berean Standard Bible Translation Tables" }],
          navigation: {
            previous: null,
            next: { book: "Genesis", chapter: 2, testament: "OT" as const },
          },
        };
      }
      return "NOT_FOUND";
    });
    const server = createServer(fetchApi);

    const verseRes = await callMcpTool(server, "get_verse", {
      reference: "Genesis 1:1",
      translation: "bsb",
      include_words: true,
    });
    assert.equal(verseRes.isError, undefined);
    assert.equal(verseRes.structuredContent, undefined);
    assert.equal(requestedPaths[0], "/verses/Genesis%201%3A1?translation=bsb&words=1");
    const verseText = (verseRes.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(
      verseText,
      /Words: In the beginning → בְּרֵאשִׁ֖ית \(bə·rê·šîṯ, H7225, Prep-b \/ N-fs\)/
    );
    assert.match(verseText, /God → אֱלֹהִ֑ים \(’ĕ·lō·hîm, H430, N-mp\)/);
    assert.match(
      verseText,
      /shall not perish → μὴ \(mē, G3361, Adv\) \+ ἀπόληται \(apolētai, G622, V-ASM-3S\)/
    );
    assert.match(verseText, /\| of silver/);
    assert.match(verseText, /H7225 רֵאשִׁית \(reshit\) — beginning, first/);
    assert.match(verseText, /Sources: Berean Standard Bible Translation Tables/);

    const chapterRes = await callMcpTool(server, "get_chapter", {
      book: "Genesis",
      chapter: 1,
      translation: "bsb",
      include_words: true,
      include_footnotes: true,
    });
    assert.equal(chapterRes.isError, undefined);
    assert.equal(chapterRes.structuredContent, undefined);
    const chapterText = (chapterRes.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(
      chapterText,
      /Words: In the beginning → בְּרֵאשִׁ֖ית \(bə·rê·šîṯ, H7225, Prep-b \/ N-fs\)/
    );
    assert.match(chapterText, /Footnotes:/);
    assert.match(chapterText, /• v\.1 \[note\]: Or When God began to create/);
    assert.match(chapterText, /Lexicon entries:/);
    assert.match(chapterText, /Sources: Berean Standard Bible Translation Tables/);
  });

  it("list_translations surfaces msb, brenton, lxx, has_footnotes, has_aligned_words, testaments, and versification", async () => {
    const { fetchApi } = createRouteMockFetchApi((path) => {
      if (path === "/translations") {
        return [
          {
            id: "bsb",
            name: "Berean Standard Bible",
            language: "en",
            license: "Public Domain",
            description: "66-book modern English translation",
            testaments: ["OT", "NT"],
            versification: "english",
            has_words: false,
            has_aligned_words: true,
            has_layout: true,
            has_segments: true,
            has_footnotes: true,
            direction: "ltr",
            script: "Latn",
          },
          {
            id: "msb",
            name: "Majority Standard Bible",
            language: "en",
            license: "Public Domain (CC0 1.0)",
            description: "Berean OT + Majority Text NT",
            testaments: ["OT", "NT"],
            versification: "english",
            has_words: false,
            has_aligned_words: false,
            has_layout: true,
            has_segments: false,
            has_footnotes: false,
            direction: "ltr",
            script: "Latn",
          },
          {
            id: "brenton",
            name: "Brenton’s Septuagint",
            language: "en",
            license: "Public Domain",
            description: "English translation of the Greek Septuagint",
            testaments: ["OT", "AP"],
            versification: "lxx",
            has_words: false,
            has_aligned_words: false,
            has_layout: true,
            has_segments: false,
            has_footnotes: true,
            direction: "ltr",
            script: "Latn",
          },
          {
            id: "lxx",
            name: "Septuagint (Greek)",
            language: "grc",
            license: "Public Domain",
            description: "Polytonic Greek Old Testament and Apocrypha",
            testaments: ["OT", "AP"],
            versification: "lxx",
            has_words: false,
            has_aligned_words: false,
            has_layout: true,
            has_segments: false,
            has_footnotes: false,
            direction: "ltr",
            script: "Grek",
          },
          {
            id: "wlc",
            name: "Westminster Leningrad Codex",
            language: "he",
            license: "Public Domain",
            description: "Hebrew Old Testament",
            testaments: ["OT"],
            versification: "wlc",
            has_words: true,
            has_aligned_words: false,
            has_layout: true,
            has_segments: false,
            has_footnotes: false,
            direction: "rtl",
            script: "Hebr",
          },
        ];
      }
      return "NOT_FOUND";
    });

    const res = await callMcpTool(createServer(fetchApi), "list_translations");
    assert.equal(res.isError, undefined);
    const text = (res.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(text, /• BSB - Berean Standard Bible/);
    assert.match(text, /Features: aligned-words \(English-to-original\), footnotes, red-letter/);
    assert.match(text, /• MSB - Majority Standard Bible/);
    assert.match(text, /• BRENTON - Brenton’s Septuagint/);
    assert.match(text, /Testaments: OT,AP \| Versification: lxx/);
    assert.match(text, /• LXX - Septuagint \(Greek\)/);
    assert.match(text, /Language: grc \| Testaments: OT,AP \| Versification: lxx/);
    assert.match(text, /Features: word-study \(original\)/);

    const structured = res.structuredContent as {
      translations?: Array<Record<string, unknown>>;
    };
    const bsb = structured.translations?.find((t) => t.id === "bsb");
    const msb = structured.translations?.find((t) => t.id === "msb");
    const brenton = structured.translations?.find((t) => t.id === "brenton");
    const lxx = structured.translations?.find((t) => t.id === "lxx");
    assert.equal(bsb?.has_aligned_words, true);
    assert.equal(bsb?.has_footnotes, true);
    assert.deepEqual(bsb?.testaments, ["OT", "NT"]);
    assert.equal(msb?.has_aligned_words, false);
    assert.equal(msb?.has_footnotes, false);
    assert.equal(brenton?.has_footnotes, true);
    assert.equal(brenton?.versification, "lxx");
    assert.deepEqual(brenton?.testaments, ["OT", "AP"]);
    assert.equal(lxx?.script, "Grek");
    assert.equal(lxx?.direction, "ltr");
    assert.equal(lxx?.versification, "lxx");
    assert.deepEqual(lxx?.testaments, ["OT", "AP"]);
  });

  it("compare_translations compares ['bsb', 'brenton', 'lxx'] cleanly", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path === "/verses/Isaiah%207%3A14?translations=bsb,brenton,lxx") {
        return {
          reference: "Isaiah 7:14",
          translations: [
            {
              id: "bsb",
              name: "Berean Standard Bible",
              language: "en",
              direction: "ltr",
              script: "Latn",
              versification: "english",
              available: true,
              verses: [],
              text: "Therefore the Lord Himself will give you a sign: Behold, the virgin will be with child...",
            },
            {
              id: "brenton",
              name: "Brenton’s Septuagint",
              language: "en",
              direction: "ltr",
              script: "Latn",
              versification: "lxx",
              available: true,
              verses: [],
              text: "Therefore the Lord himself shall give you a sign; behold, a virgin shall conceive in the womb...",
            },
            {
              id: "lxx",
              name: "Septuagint (Greek)",
              language: "grc",
              direction: "ltr",
              script: "Grek",
              versification: "lxx",
              available: true,
              verses: [],
              text: "διὰ τοῦτο δώσει Κύριος αὐτὸς ὑμῖν σημεῖον· ἰδοὺ ἡ παρθένος ἐν γαστρὶ ἕξει...",
            },
          ],
        };
      }
      return "NOT_FOUND";
    });
    const server = createServer(fetchApi);

    const lxxCmp = await callMcpTool(server, "compare_translations", {
      reference: "Isaiah 7:14",
      translations: ["bsb", "brenton", "lxx"],
    });
    assert.equal(lxxCmp.isError, undefined);
    const lxxText = (lxxCmp.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(lxxText, /BSB \(Berean Standard Bible\)/);
    assert.match(lxxText, /BRENTON \(Brenton’s Septuagint\)/);
    assert.match(lxxText, /LXX \(Septuagint \(Greek\)\)/);
    assert.match(lxxText, /ἰδοὺ ἡ παρθένος/);
    assert.deepEqual(requestedPaths, [
      "/verses/Isaiah%207%3A14?translations=bsb,brenton,lxx",
    ]);
  });

  it("supports OT,AP filtering in search_bible and list_books, and serves lxx/brenton cleanly in read_bible", async () => {
    const { fetchApi, requestedPaths } = createRouteMockFetchApi((path) => {
      if (path.startsWith("/search?")) {
        return {
          query: "κυριος",
          translation: "lxx",
          total: 1,
          results: [
            {
              reference: "Wisdom 1:1",
              book: "WIS",
              book_name: "Wisdom of Solomon",
              chapter: 1,
              verse: 1,
              text: "Ἀγαπήσατε δικαιοσύνην",
            },
          ],
        };
      }
      if (path === "/books") {
        return [
          { id: "GEN", name: "Genesis", testament: "OT", chapters: 50, aliases: ["Gen"] },
          { id: "JHN", name: "John", testament: "NT", chapters: 21, aliases: ["Jn"] },
          { id: "WIS", name: "Wisdom of Solomon", testament: "AP", chapters: 19, aliases: ["Wis"] },
        ];
      }
      if (path.startsWith("/chapters/PS2/1?") && path.includes("translation=lxx")) {
        return {
          book: { id: "PS2", name: "Psalm 151", testament: "AP" as const },
          chapter: 1,
          translation: { id: "lxx", name: "Septuagint (Greek)", language: "grc" },
          verses: [{ verse: 1, text: "Μικρὸς ἤμην ἐν τοῖς ἀδελφοῖς μου" }],
          verse_count: 1,
          navigation: {
            previous: { book: "Prayer of Manasseh", chapter: 1, testament: "AP" as const },
            next: null,
          },
        };
      }
      return "NOT_FOUND";
    });
    const server = createServer(fetchApi);

    const searchRes = await callMcpTool(server, "search_bible", {
      query: "κυριος",
      translation: "lxx",
      testament: "ot, ap",
    });
    assert.equal(searchRes.isError, undefined);
    assert.ok(requestedPaths.some((p) => p.includes("testament=OT%2CAP") && p.includes("translation=lxx")));

    const booksRes = await callMcpTool(server, "list_books", { testament: "OT,AP" });
    assert.equal(booksRes.isError, undefined);
    const booksText = (booksRes.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(booksText, /OLD TESTAMENT/);
    assert.match(booksText, /APOCRYPHA/);
    assert.doesNotMatch(booksText, /NEW TESTAMENT/);
    const structuredBooks = booksRes.structuredContent as {
      books: Array<{ id: string; testament: string }>;
    };
    assert.deepEqual(
      structuredBooks.books.map((b) => b.id),
      ["GEN", "WIS"]
    );

    const readerRes = await callMcpTool(server, "read_bible", {
      reference: "PS2 1",
      translation: "lxx",
    });
    assert.equal(readerRes.isError, undefined);
    const structuredReader = readerRes.structuredContent as {
      direction: string;
      script: string;
      language: string;
      viewType: string;
    };
    assert.equal(structuredReader.viewType, "chapter");
    assert.equal(structuredReader.direction, "ltr");
    assert.equal(structuredReader.script, "Grek");
    assert.equal(structuredReader.language, "grc");
  });
});
