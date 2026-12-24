import assert from "node:assert/strict";
import test from "node:test";
import { createSignifydClient } from "../src/client.ts";

test("client sends v3 requests with Basic Auth and normalizes decisions", async () => {
  const calls = [];
  const client = createSignifydClient("test-api-key", async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({
      caseId: 42,
      decision: { checkpointAction: "REJECT" },
      score: 91,
      guaranteeDisposition: "DECLINED",
    }), { status: 201 });
  });
  const response = await client.sale({ orderId: "order-1", purchase: { currency: "USD", totalPrice: 1.25 } });
  assert.equal(calls[0].url, "https://api.signifyd.com/v3/orders/events/sales");
  assert.equal(calls[0].init.headers.authorization, `Basic ${btoa("test-api-key:")}`);
  assert.equal(response.caseId, "42");
  assert.equal(response.decision, "REJECT");
});

test("client reports safe status-only errors and enforces bounded timeout values", async () => {
  const client = createSignifydClient("super-secret-key", async () => new Response("sensitive body", { status: 403 }));
  await assert.rejects(client.sale({}), error => {
    assert.equal(error.message, "Signifyd request failed with status 403.");
    assert.equal(error.message.includes("super-secret-key"), false);
    assert.equal(error.message.includes("sensitive body"), false);
    return true;
  });
  assert.throws(() => createSignifydClient("key", fetch, 0), /Timeout/);
});
