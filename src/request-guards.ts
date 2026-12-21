/**
 * Request-level guards for the public /mcp endpoint: bounded body reads and
 * rate-limit key normalization. Kept out of index.ts, which may only export
 * the Worker handler.
 */

/**
 * Upper bound on bytes drained after a body exceeds `maxBytes`. Draining a modest
 * tail lets an accidental slightly-oversized upload receive a clean 413 instead of
 * a dropped connection while preventing unbounded streaming / trickle DoS.
 */
export const MAX_DRAIN_BYTES = 1024 * 1024;

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith("0")) return null;
    const value = Number(part);
    if (value < 0 || value > 255) return null;
    octets.push(value);
  }
  return octets as [number, number, number, number];
}

/**
 * Collapse an IPv6 address to its /64 prefix for rate-limit keying. A single
 * subscriber is normally routed a whole /64, so keying on the full address would
 * hand them a fresh bucket per address. IPv4, IPv4-mapped IPv6 (dotted or hex
 * form) and anything unparseable are normalized safely.
 */
export function rateLimitKeyForIp(rawIp: string): string {
  const ip = rawIp.trim();
  if (!ip.includes(":")) return ip;

  let normalized = ip;
  const lastColon = ip.lastIndexOf(":");
  const tailPart = ip.slice(lastColon + 1);
  if (tailPart.includes(".")) {
    const octets = parseIpv4Octets(tailPart);
    if (!octets) return ip;
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${ip.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = normalized.split("::");
  if (halves.length > 2) return ip;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves[1] ? halves[1].split(":") : [];

  let groups: string[];
  if (halves.length === 2) {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return ip;
    groups = [...head, ...Array<string>(missing).fill("0"), ...tail];
  } else {
    if (head.length !== 8) return ip;
    groups = head;
  }

  if (!groups.every((group) => /^[0-9a-f]{1,4}$/i.test(group))) {
    return ip;
  }

  const values = groups.map((group) => parseInt(group, 16));
  if (
    values[0] === 0 &&
    values[1] === 0 &&
    values[2] === 0 &&
    values[3] === 0 &&
    values[4] === 0 &&
    values[5] === 0xffff
  ) {
    const hi = values[6]!;
    const lo = values[7]!;
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }

  return `${values.slice(0, 4).map((v) => v.toString(16)).join(":")}::/64`;
}

/**
 * Read a request body as text, holding at most `maxBytes` of it. Returns `null`
 * when the body is too large: a declared Content-Length over the cap is rejected
 * without reading, and an undeclared body is drained up to `maxDrainBytes` before
 * cancelling the stream.
 */
export async function readBodyCapped(
  request: Request,
  maxBytes: number,
  maxDrainBytes = MAX_DRAIN_BYTES
): Promise<string | null> {
  const rawLength = request.headers.get("content-length")?.trim();
  if (rawLength && /^\d+$/.test(rawLength) && Number(rawLength) > maxBytes) {
    return null;
  }
  if (!request.body) {
    return "";
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  const drainLimit = Math.max(maxBytes, maxDrainBytes);
  let total = 0;
  let tooLarge = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (tooLarge) {
        if (total > drainLimit) {
          await reader.cancel().catch(() => {});
          return null;
        }
        continue;
      }
      if (total > maxBytes) {
        // Keep reading up to drainLimit without buffering so small overages get a
        // clean 413 instead of a connection reset, then cancel larger streams.
        tooLarge = true;
        chunks.length = 0;
        if (total > drainLimit) {
          await reader.cancel().catch(() => {});
          return null;
        }
        continue;
      }
      chunks.push(value);
    }
  } catch (err) {
    if (tooLarge) return null;
    throw err;
  } finally {
    reader.releaseLock();
  }
  if (tooLarge) {
    return null;
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Number of JSON-RPC messages in a request body: the array length for a batch,
 * otherwise 1. Unparseable bodies count as 1 and are left for the MCP handler
 * to reject with its own protocol error.
 */
export function countJsonRpcMessages(bodyText: string): number {
  try {
    const parsed: unknown = JSON.parse(bodyText);
    return Array.isArray(parsed) ? parsed.length : 1;
  } catch {
    return 1;
  }
}
