import assert from "node:assert/strict";
import test from "node:test";
import { parseSignifydWebhook, verifySignifydSignature } from "../src/webhook.ts";

const apiKey = "test-key-not-a-real-credential";
const body = new TextEncoder().encode(JSON.stringify({
  orderId: "order-17",
  caseId: "case-4",
  decision: { checkpointAction: "ACCEPT" },
  score: 12,
  guaranteeDisposition: "INELIGIBLE",
}));

async function sign(bytes, key = apiKey) {
  const cryptoKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), {
    name: "HMAC",
    hash: "SHA-256",
  }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, bytes);
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}

test("valid HMAC-SHA256 signature verifies over exact raw bytes", async () => {
  assert.equal(await verifySignifydSignature(body, await sign(body), apiKey), true);
  assert.deepEqual(parseSignifydWebhook(body, "case.updated"), {
    orderId: "order-17",
    caseId: "case-4",
    decision: "ACCEPT",
    score: 12,
    guaranteeDisposition: "INELIGIBLE",
  });
});

test("body tampering, wrong key, missing signature, and invalid Base64 fail closed", async () => {
  const signature = await sign(body);
  const tampered = body.slice();
  tampered[0] = (tampered[0] ?? 0) ^ 1;
  assert.equal(await verifySignifydSignature(tampered, signature, apiKey), false);
  assert.equal(await verifySignifydSignature(body, signature, "wrong-key"), false);
  assert.equal(await verifySignifydSignature(body, null, apiKey), false);
  assert.equal(await verifySignifydSignature(body, "not base64!", apiKey), false);
  assert.equal(await verifySignifydSignature(body, signature, ""), false);
});

test("webhook parser rejects malformed, incomplete, and oversized payloads", async () => {
  assert.equal(parseSignifydWebhook(new TextEncoder().encode("{"), "case.updated"), null);
  assert.equal(parseSignifydWebhook(new TextEncoder().encode('{"orderId":"o"}'), "case.updated"), null);
  assert.equal(parseSignifydWebhook(body, ""), null);
  assert.equal(await verifySignifydSignature(new Uint8Array(1_048_577), "invalid", apiKey), false);
});
