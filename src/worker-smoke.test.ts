import assert from "node:assert/strict";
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
  const { contents } = await client.readResource({ uri: "ui://bible/reader.html" });
  const reader = contents[0];
  assert.ok(reader && "text" in reader);
  assert.match(reader.text, /<html\b/i);
});
