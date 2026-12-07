// HMAC-SHA256 request signing shared by both directions of the n8n integration.
//
// Signed message: `${timestamp}.${rawBody}` where timestamp is Unix seconds.
// Headers:        x-lendloop-timestamp: <seconds>
//                 x-lendloop-signature: v1=<hex digest>
//
// Binding the timestamp into the MAC lets the receiver reject replays outside a
// short window, and the version prefix leaves room to rotate the scheme later.
// Only Web Crypto is used, so this runs unchanged in the Convex runtime, in
// Node and in the vitest edge environment.

export const TIMESTAMP_HEADER = "x-lendloop-timestamp";
export const SIGNATURE_HEADER = "x-lendloop-signature";
export const SIGNATURE_VERSION = "v1";
export const REPLAY_WINDOW_SECONDS = 300;
/** Secrets shorter than this are treated as "not configured". */
export const MIN_SECRET_LENGTH = 32;

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export async function computeSignature(
  secret: string,
  timestamp: string,
  body: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${timestamp}.${body}`),
  );
  return toHex(mac);
}

/**
 * Compares two strings without returning early on the first difference, so the
 * time taken does not reveal how much of a forged signature was correct.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  const length = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < length; i++) {
    diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  }
  return diff === 0;
}

export function isUsableSecret(secret: string | undefined): secret is string {
  return typeof secret === "string" && secret.length >= MIN_SECRET_LENGTH;
}

export async function signPayload(
  secret: string,
  body: string,
  nowMs: number = Date.now(),
): Promise<Record<string, string>> {
  const timestamp = Math.floor(nowMs / 1000).toString();
  const digest = await computeSignature(secret, timestamp, body);
  return {
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: `${SIGNATURE_VERSION}=${digest}`,
  };
}

export type VerifyFailure =
  | "missing_headers"
  | "malformed_timestamp"
  | "stale_timestamp"
  | "malformed_signature"
  | "bad_signature";

export type VerifyResult = { ok: true } | { ok: false; reason: VerifyFailure };

export async function verifySignature(input: {
  secret: string;
  body: string;
  timestamp: string | null;
  signature: string | null;
  nowMs?: number;
  toleranceSeconds?: number;
}): Promise<VerifyResult> {
  const {
    secret,
    body,
    timestamp,
    signature,
    nowMs = Date.now(),
    toleranceSeconds = REPLAY_WINDOW_SECONDS,
  } = input;

  if (!timestamp || !signature) return { ok: false, reason: "missing_headers" };
  if (!/^\d{1,12}$/.test(timestamp)) {
    return { ok: false, reason: "malformed_timestamp" };
  }
  // Reject both old and far-future timestamps (clock skew is allowed for).
  const ageSeconds = Math.abs(Math.floor(nowMs / 1000) - Number(timestamp));
  if (ageSeconds > toleranceSeconds) {
    return { ok: false, reason: "stale_timestamp" };
  }

  const prefix = `${SIGNATURE_VERSION}=`;
  if (!signature.startsWith(prefix)) {
    return { ok: false, reason: "malformed_signature" };
  }
  const provided = signature.slice(prefix.length).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(provided)) {
    return { ok: false, reason: "malformed_signature" };
  }

  const expected = await computeSignature(secret, timestamp, body);
  return timingSafeEqual(expected, provided)
    ? { ok: true }
    : { ok: false, reason: "bad_signature" };
}
