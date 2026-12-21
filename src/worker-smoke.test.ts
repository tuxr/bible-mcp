import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { unstable_dev } from "wrangler";

// A successful bundle and a direct call to worker.fetch() don't exercise
// workerd's entrypoint validation. Discovery needs neither D1 nor an API server.
it("boots the local Worker and serves the advertised MCP catalog and reader", { timeout: 30_000 }, async (t) => {
  const worker = await unstable_dev("src/index.ts", {
    env: "dev",
    local: true,
    persist: false,
    ip: "127.0.0.1",
    port: 0,
    inspectorPort: 0,
    logLevel: "error",
    experimental: { disableDevRegistry: true, disableExperimentalWarning: true, watch: false },
  });
  const client = new Client({ name: "worker-smoke", version: "1.0.0" });
  t.after(async () => {
    try {
      await client.close();
    } finally {
      await worker.stop();
    }
  });

  const base = new URL(`http://127.0.0.1:${worker.port}/`);
  // The local proxy may be ready while the Worker is still booting. Bound
  // this request separately so a failed boot does not hold the test open.
  const response = await fetch(base, {
    signal: AbortSignal.any([t.signal, AbortSignal.timeout(10_000)]),
  }).catch((cause: unknown) => {
    throw new Error("Worker did not respond at /. Run npm run dev:local to see startup errors.", { cause });
  });
  assert.equal(response.status, 200);
  const info = (await response.json()) as { tools: string[]; prompts: string[] };
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base)));
  const { tools } = await client.listTools();
  const { prompts } = await client.listPrompts();
  assert.deepEqual(info.tools.sort(), tools.map((tool) => tool.name).sort());
  assert.deepEqual(info.prompts.sort(), prompts.map((prompt) => prompt.name).sort());

  await t.test("keeps the public guide, README and plugin aligned with discovery", async () => {
    const read = (path: string) => readFile(new URL(path, import.meta.url), "utf8");
    const [page, readme, skill, config] = await Promise.all([
      read("../docs/index.html"),
      read("../README.md"),
      read("../skills/scripture-lookup/SKILL.md"),
      read("../mcp.json"),
    ]);
    const names = (text: string, pattern: RegExp) =>
      Array.from(text.matchAll(pattern), (match) => match[1]).sort();
    assert.deepEqual(names(page, /class="tool-name"[^>]*>([\w-]+)</g), info.tools);
    assert.deepEqual(names(page, /class="prompt-name"[^>]*>([\w-]+)</g), info.prompts);
    assert.deepEqual(names(readme, /^\|\s*`([\w-]+)`\s*\|/gm), [...info.tools, ...info.prompts].sort());
    assert.deepEqual(names(skill, /^- \*\*`(\w+_\w+)`\*\*/gm), info.tools);
    const endpoint = JSON.parse(config).mcpServers.bible.url;
    assert.equal(page.match(/id="mcp-url">([^<]+)/)?.[1], endpoint);
    assert.ok(readme.includes(endpoint));
  });

  const { contents } = await client.readResource({ uri: "ui://bible/reader.html" });
  const reader = contents[0];
  assert.ok(reader && "text" in reader);
  assert.match(reader.text, /<html\b/i);

  const healthRes = await fetch(new URL("/health", base), {
    signal: AbortSignal.any([t.signal, AbortSignal.timeout(5_000)]),
  });
  assert.ok(healthRes.status === 200 || healthRes.status === 503);
  assert.equal(healthRes.headers.get("Cache-Control"), "no-store");
  assert.equal(healthRes.headers.get("X-Content-Type-Options"), "nosniff");
  const healthBody = (await healthRes.json()) as { status: string; version: string };
  assert.equal(healthBody.status, healthRes.status === 200 ? "ok" : "degraded");
  assert.equal(typeof healthBody.version, "string");
});
