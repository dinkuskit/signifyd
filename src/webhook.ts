import type { Decision } from "./protocol.js";

export interface SignifydWebhookCase {
  orderId: string;
  caseId: string | null;
  decision: Decision;
  score: number | null;
  guaranteeDisposition: string | null;
}

const MAX_WEBHOOK_BYTES = 1_048_576;

function decodeBase64(value: string): Uint8Array | null {
  if (value.length !== 44) return null;
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null;
  try {
    const binary = atob(value);
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    return btoa(String.fromCharCode(...bytes)) === value ? bytes : null;
  } catch {
    return null;
  }
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
}

export async function verifySignifydSignature(
  rawBody: Uint8Array,
  signature: string | null | undefined,
  apiKey: string,
): Promise<boolean> {
  if (!signature || !apiKey || rawBody.byteLength > MAX_WEBHOOK_BYTES) return false;
  const provided = decodeBase64(signature);
  if (!provided || provided.length !== 32) return false;
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(apiKey),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const bodyBuffer = new ArrayBuffer(rawBody.byteLength);
    new Uint8Array(bodyBuffer).set(rawBody);
    const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, bodyBuffer));
    return constantTimeEqual(expected, provided);
  } catch {
    return false;
  }
}

export function parseSignifydWebhook(rawBody: Uint8Array, topic: string): SignifydWebhookCase | null {
  if (!topic || topic.length > 200 || rawBody.byteLength > MAX_WEBHOOK_BYTES) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rawBody));
    if (typeof parsed !== "object" || parsed === null) return null;
    const body = parsed as Record<string, unknown>;
    const orderId = body.orderId;
    const caseId = body.caseId;
    const decisionObject = typeof body.decision === "object" && body.decision !== null
      ? body.decision as Record<string, unknown>
      : null;
    const checkpointAction = decisionObject?.checkpointAction ?? body.checkpointAction;
    if (typeof orderId !== "string" || orderId.length === 0 || orderId.length > 200) return null;
    if (caseId !== undefined && caseId !== null && typeof caseId !== "string" && typeof caseId !== "number") return null;
    if (typeof checkpointAction !== "string") return null;
    const normalized = checkpointAction.toUpperCase();
    if (normalized !== "ACCEPT" && normalized !== "HOLD" && normalized !== "REJECT" && normalized !== "PENDING") return null;
    const score = typeof body.score === "number" && Number.isFinite(body.score) ? body.score : null;
    const guarantee = body.guaranteeDisposition;
    return {
      orderId,
      caseId: caseId === undefined || caseId === null ? null : String(caseId),
      decision: normalized,
      score,
      guaranteeDisposition: typeof guarantee === "string" && guarantee.length <= 100 ? guarantee : null,
    };
  } catch {
    return null;
  }
}
