import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { countJsonRpcMessages, rateLimitKeyForIp, readBodyCapped } from "./request-guards.ts";

describe("rateLimitKeyForIp", () => {
  it("leaves IPv4 addresses unchanged", () => {
    assert.equal(rateLimitKeyForIp("203.0.113.7"), "203.0.113.7");
  });

  it("collapses IPv6 addresses in the same /64 onto one key", () => {
    const a = rateLimitKeyForIp("2001:db8:12:34:aaaa:bbbb:cccc:dddd");
    assert.equal(a, "2001:db8:12:34::/64");
    assert.equal(rateLimitKeyForIp("2001:0DB8:0012:0034::1"), a);
    assert.equal(rateLimitKeyForIp("2001:db8:12:35::1"), "2001:db8:12:35::/64");
  });

  it("unwraps IPv4-mapped IPv6 (dotted, hex, expanded) and passes malformed input through", () => {
    assert.equal(rateLimitKeyForIp("::ffff:198.51.100.4"), "198.51.100.4");
    assert.equal(rateLimitKeyForIp("::ffff:c633:6404"), "198.51.100.4");
    assert.equal(rateLimitKeyForIp("0:0:0:0:0:ffff:198.51.100.4"), "198.51.100.4");
    assert.equal(rateLimitKeyForIp("  2001:db8::1  "), "2001:db8:0:0::/64");
    assert.equal(rateLimitKeyForIp("::ffff:999.999.999.999"), "::ffff:999.999.999.999");
    assert.equal(rateLimitKeyForIp("2001:db8::1::2"), "2001:db8::1::2");
    assert.equal(rateLimitKeyForIp("2001:db8:::1"), "2001:db8:::1");
    assert.equal(rateLimitKeyForIp("2001:db8:12:34::5:6:7:8"), "2001:db8:12:34::5:6:7:8");
    assert.equal(rateLimitKeyForIp("2001:db8:12:34:zzzz:zzzz:zzzz:zzzz"), "2001:db8:12:34:zzzz:zzzz:zzzz:zzzz");
    assert.equal(rateLimitKeyForIp("1:2:3:4:5:6:7:"), "1:2:3:4:5:6:7:");
    assert.equal(rateLimitKeyForIp("1:2:3"), "1:2:3");
  });
});

describe("readBodyCapped", () => {
  const post = (body: BodyInit, headers: Record<string, string> = {}) =>
    new Request("https://mcp.lucetbible.com/mcp", { method: "POST", body, headers });

  it("returns the body text when it fits", async () => {
    assert.equal(await readBodyCapped(post('{"a":"é"}'), 64), '{"a":"é"}');
  });

  it("returns an empty string for a request without a body", async () => {
    const request = new Request("https://mcp.lucetbible.com/mcp", { method: "POST" });
    assert.equal(await readBodyCapped(request, 64), "");
  });

  it("rejects a declared Content-Length over the cap without reading", async () => {
    const request = post("x", { "content-length": "9999" });
    assert.equal(await readBodyCapped(request, 64), null);
    assert.equal(request.bodyUsed, false);
  });

  it("drains a slightly oversized stream cleanly and cancels once past the drain cap", async () => {
    let smallPulls = 0;
    const smallStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (smallPulls >= 5) {
          controller.close();
          return;
        }
        smallPulls++;
        controller.enqueue(new Uint8Array(40));
      },
    });
    const smallReq = new Request("https://mcp.lucetbible.com/mcp", {
      method: "POST",
      body: smallStream,
      // @ts-expect-error Node requires duplex for streamed request bodies.
      duplex: "half",
    });
    assert.equal(await readBodyCapped(smallReq, 100, 400), null);
    assert.equal(smallPulls, 5);

    let bigPulls = 0;
    let cancelled = false;
    const bigStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        bigPulls++;
        controller.enqueue(new Uint8Array(100));
      },
      cancel() {
        cancelled = true;
      },
    });
    const bigReq = new Request("https://mcp.lucetbible.com/mcp", {
      method: "POST",
      body: bigStream,
      headers: { "content-length": "10" },
      // @ts-expect-error Node requires duplex for streamed request bodies.
      duplex: "half",
    });
    assert.equal(await readBodyCapped(bigReq, 100, 400), null);
    assert.equal(cancelled, true);
    assert.ok(bigPulls <= 6, `expected cancellation near drain cap, got ${bigPulls} pulls`);
  });

  it("returns null if the stream errors after already exceeding maxBytes", async () => {
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        if (pulls === 1) {
          controller.enqueue(new Uint8Array(150));
          return;
        }
        controller.error(new Error("client reset"));
      },
    });
    const request = new Request("https://mcp.lucetbible.com/mcp", {
      method: "POST",
      body: stream,
      // @ts-expect-error Node requires duplex for streamed request bodies.
      duplex: "half",
    });
    assert.equal(await readBodyCapped(request, 100, 400), null);
  });
});

describe("countJsonRpcMessages", () => {
  it("counts batch entries and treats everything else as one message", () => {
    assert.equal(countJsonRpcMessages('{"jsonrpc":"2.0","id":1,"method":"ping"}'), 1);
    assert.equal(countJsonRpcMessages("[{},{},{}]"), 3);
    assert.equal(countJsonRpcMessages("[]"), 0);
    assert.equal(countJsonRpcMessages("not json"), 1);
    assert.equal(countJsonRpcMessages(""), 1);
  });
});
