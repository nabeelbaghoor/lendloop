import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  computeSignature,
  isUsableSecret,
  signPayload,
  timingSafeEqual,
  verifySignature,
} from "./hmac";

const SECRET = "test-secret-0123456789abcdef0123456789abcdef";
const BODY = JSON.stringify({ type: "reminder.result", loanId: "abc" });
const NOW = 1_800_000_000_000;

async function signed(body = BODY, nowMs = NOW, secret = SECRET) {
  const headers = await signPayload(secret, body, nowMs);
  return {
    timestamp: headers[TIMESTAMP_HEADER],
    signature: headers[SIGNATURE_HEADER],
  };
}

describe("computeSignature", () => {
  it("matches a reference HMAC-SHA256 over `${timestamp}.${body}`", async () => {
    const expected = createHmac("sha256", SECRET)
      .update(`1800000000.${BODY}`)
      .digest("hex");
    expect(await computeSignature(SECRET, "1800000000", BODY)).toBe(expected);
  });
});

describe("signPayload", () => {
  it("emits a unix-seconds timestamp and a versioned signature", async () => {
    const { timestamp, signature } = await signed();
    expect(timestamp).toBe("1800000000");
    expect(signature).toMatch(/^v1=[0-9a-f]{64}$/);
  });
});

describe("verifySignature", () => {
  it("accepts a valid signature", async () => {
    const headers = await signed();
    await expect(
      verifySignature({ secret: SECRET, body: BODY, nowMs: NOW, ...headers }),
    ).resolves.toEqual({ ok: true });
  });

  it("accepts small clock skew inside the replay window", async () => {
    const headers = await signed(BODY, NOW - 60_000);
    const result = await verifySignature({
      secret: SECRET,
      body: BODY,
      nowMs: NOW,
      ...headers,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a tampered body", async () => {
    const headers = await signed();
    const result = await verifySignature({
      secret: SECRET,
      body: BODY.replace("abc", "xyz"),
      nowMs: NOW,
      ...headers,
    });
    expect(result).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a signature made with another secret", async () => {
    const headers = await signed(BODY, NOW, `${SECRET}-other`);
    const result = await verifySignature({
      secret: SECRET,
      body: BODY,
      nowMs: NOW,
      ...headers,
    });
    expect(result).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a replayed request older than the window", async () => {
    const headers = await signed(BODY, NOW - 301_000);
    const result = await verifySignature({
      secret: SECRET,
      body: BODY,
      nowMs: NOW,
      ...headers,
    });
    expect(result).toEqual({ ok: false, reason: "stale_timestamp" });
  });

  it("rejects timestamps too far in the future", async () => {
    const headers = await signed(BODY, NOW + 301_000);
    const result = await verifySignature({
      secret: SECRET,
      body: BODY,
      nowMs: NOW,
      ...headers,
    });
    expect(result).toEqual({ ok: false, reason: "stale_timestamp" });
  });

  it("rejects a valid signature moved to a different timestamp", async () => {
    const { signature } = await signed();
    const result = await verifySignature({
      secret: SECRET,
      body: BODY,
      nowMs: NOW,
      signature,
      timestamp: "1800000001",
    });
    expect(result).toEqual({ ok: false, reason: "bad_signature" });
  });

  it.each([
    [{ timestamp: null, signature: "v1=00" }, "missing_headers"],
    [{ timestamp: "1800000000", signature: null }, "missing_headers"],
    [{ timestamp: "soon", signature: "v1=00" }, "malformed_timestamp"],
    [{ timestamp: "1800000000", signature: "sha256=abc" }, "malformed_signature"],
    [{ timestamp: "1800000000", signature: "v1=not-hex" }, "malformed_signature"],
  ] as const)("rejects malformed headers %#", async (headers, reason) => {
    const result = await verifySignature({
      secret: SECRET,
      body: BODY,
      nowMs: NOW,
      ...headers,
    });
    expect(result).toEqual({ ok: false, reason });
  });
});

describe("timingSafeEqual", () => {
  it("compares strings of equal and different lengths", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
    expect(timingSafeEqual("", "")).toBe(true);
  });
});

describe("isUsableSecret", () => {
  it("requires at least 32 characters", () => {
    expect(isUsableSecret(undefined)).toBe(false);
    expect(isUsableSecret("short")).toBe(false);
    expect(isUsableSecret(SECRET)).toBe(true);
  });
});
