import assert from "node:assert/strict";
import test from "node:test";
import {
  createSignifydSessionId,
  readSignifydWebhookHeaders,
  signifydScriptAttrs,
} from "../src/store.mjs";

test("store helper provides CSP-safe fingerprint script attributes", () => {
  assert.deepEqual(signifydScriptAttrs("session-123"), {
    src: "https://cdn-scripts.signifyd.com/api/script-tag.js",
    async: true,
    "data-order-session-id": "session-123",
  });
  assert.throws(() => signifydScriptAttrs(""), /session ID/);
});

test("store helper generates UUID-shaped session IDs and reads forwarding headers", () => {
  assert.match(createSignifydSessionId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const headers = readSignifydWebhookHeaders(new Headers({
    "SIGNIFYD-SEC-HMAC-SHA256": "signature",
    "X-Signifyd-Topic": "case.updated",
  }));
  assert.deepEqual(headers, { signature: "signature", topic: "case.updated" });
});
