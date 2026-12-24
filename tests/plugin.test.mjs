import assert from "node:assert/strict";
import test from "node:test";
import plugin from "../dist/plugin.mjs";

function createContext({ mode = "sandbox", apiKey = "test-api-key", response = {} } = {}) {
  const records = new Map();
  let revision = 0;
  const settings = new Map([["mode", mode], ["checkpoint", "sale"], ["apiKey", apiKey]]);
  const calls = [];
  const collection = {
    async get(id) { return records.get(id) ?? null; },
    async getVersioned(id) {
      const value = records.get(id);
      return value === undefined ? null : { value, revision: String(revision) };
    },
    async compareAndSet(id, expected, value) {
      const current = records.has(id) ? String(revision) : null;
      if (current !== expected) return { applied: false };
      revision += 1;
      records.set(id, structuredClone(value));
      return { applied: true, revision: String(revision) };
    },
    async query() {
      return { items: [...records.entries()].map(([id, data]) => ({ id, data })), hasMore: false };
    },
  };
  const ctx = {
    storage: { cases: collection },
    settings: {
      async get(key) { return settings.get(key) ?? null; },
      async set(key, value) { settings.set(key, value); },
    },
    http: {
      async fetch(url, init) {
        calls.push({ url, init });
        return new Response(JSON.stringify(response), { status: 201 });
      },
    },
    log: { warn() {}, info() {}, error() {}, debug() {} },
  };
  return { ctx, calls, records, settings };
}

function route(input, extra = {}) {
  return { input, request: { url: "/", method: "POST", headers: {} }, ...extra };
}

function webhookPayload(response) {
  return JSON.parse(response.body.value);
}

async function signature(body, key) {
  const cryptoKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), {
    name: "HMAC",
    hash: "SHA-256",
  }, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", cryptoKey, body);
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

const orderEvent = {
  type: "order.paid",
  order: {
    orderId: "order-1",
    purchase: { orderChannel: "WEB", currency: "USD", totalMinor: 1299, products: [] },
  },
};

test("mode off makes no outbound request", async () => {
  const { ctx, calls } = createContext({ mode: "off" });
  const result = await plugin.routes["courier/inbox"].handler(route(orderEvent), ctx);
  assert.deepEqual(result, { accepted: true, screened: false });
  assert.equal(calls.length, 0);
});

test("paid orders submit a sale once and persist the decision", async () => {
  const { ctx, calls, records } = createContext({
    response: { caseId: "case-1", decision: { checkpointAction: "HOLD" }, score: 44, guaranteeDisposition: "PENDING" },
  });
  const handler = plugin.routes["courier/inbox"].handler;
  const first = await handler(route(orderEvent), ctx);
  const replay = await handler(route(orderEvent), ctx);
  assert.deepEqual(first, { accepted: true, decision: "HOLD" });
  assert.deepEqual(replay, { accepted: true, replay: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.signifyd.com/v3/orders/events/sales");
  assert.equal(records.get("order-1").decision, "HOLD");
  assert.equal(records.get("order-1").caseId, "case-1");
});

test("valid webhook updates a case idempotently and forged signatures do not mutate it", async () => {
  const { ctx, records } = createContext({ response: { caseId: "case-1", decision: { checkpointAction: "HOLD" } } });
  await plugin.routes["courier/inbox"].handler(route(orderEvent), ctx);
  const held = structuredClone(records.get("order-1"));
  const body = new TextEncoder().encode(JSON.stringify({
    orderId: "order-1",
    caseId: "case-1",
    decision: { checkpointAction: "ACCEPT" },
  }));
  const validSignature = await signature(body, "test-api-key");
  const webhook = plugin.routes["webhook/ingest"].handler;
  const forged = await webhook(route({
    rawBodyBase64: Buffer.from(body).toString("base64"),
    signature: "AA==",
    topic: "case.updated",
  }), ctx);
  assert.equal(forged.status, 401);
  assert.deepEqual(webhookPayload(forged), { accepted: false });
  assert.deepEqual(records.get("order-1"), held);
  const firstUpdate = await webhook(route({
    rawBodyBase64: Buffer.from(body).toString("base64"),
    signature: validSignature,
    topic: "case.updated",
  }), ctx);
  assert.equal(firstUpdate.status, 200);
  assert.deepEqual(webhookPayload(firstUpdate), { accepted: true, updated: true });
  const accepted = structuredClone(records.get("order-1"));
  assert.equal(accepted.decision, "ACCEPT");
  const duplicate = await webhook(route({
    rawBodyBase64: Buffer.from(body).toString("base64"),
    signature: validSignature,
    topic: "case.updated",
  }), ctx);
  assert.deepEqual(webhookPayload(duplicate), { accepted: true, updated: false });
  assert.deepEqual(records.get("order-1"), accepted);
});

test("shipped orders submit fulfillment for an existing case even after screening is turned off", async () => {
  const { ctx, calls, settings } = createContext({ response: { caseId: "case-1", decision: { checkpointAction: "ACCEPT" } } });
  const inbox = plugin.routes["courier/inbox"].handler;
  await inbox(route(orderEvent), ctx);
  settings.set("mode", "off");
  const shipped = { type: "order.shipped", order: { orderId: "order-1", fulfillments: [{ shipmentId: "ship-1" }] } };
  assert.deepEqual(await inbox(route(shipped), ctx), { accepted: true });
  assert.deepEqual(await inbox(route(shipped), ctx), { accepted: true, replay: true });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, "https://api.signifyd.com/v3/orders/events/fulfillments");
});

test("admin view indicates key configuration without rendering the secret", async () => {
  const secret = "never-render-this-secret";
  const { ctx } = createContext({ apiKey: secret });
  const result = await plugin.routes.admin.handler(route({ type: "page_load" }, {
    user: { role: 100 },
    ui: { surface: "admin-page" },
  }), ctx);
  const rendered = JSON.stringify(result);
  assert.equal(rendered.includes(secret), false);
  assert.equal(rendered.includes("Configured"), true);
  assert.equal(rendered.includes("Recent screened orders"), true);
});

test("decision read returns UNSCREENED for orders without a case", async () => {
  const { ctx } = createContext();
  assert.deepEqual(await plugin.routes["decision/read"].handler(route({ orderId: "missing" }), ctx), {
    orderId: "missing",
    decision: "UNSCREENED",
    caseId: null,
    score: null,
    guaranteeDisposition: null,
  });
});

test("transient Signifyd HTTP errors on paid and shipped events remain retryable", async () => {
  let failNext = true;
  const { ctx, calls } = createContext({ response: { caseId: "case-retry", decision: { checkpointAction: "ACCEPT" } } });
  const realFetch = ctx.http.fetch;
  ctx.http.fetch = async (url, init) => {
    if (failNext) {
      failNext = false;
      return new Response("upstream unavailable", { status: 503 });
    }
    return realFetch(url, init);
  };
  const inbox = plugin.routes["courier/inbox"].handler;
  const firstPaid = await inbox(route(orderEvent), ctx);
  assert.equal(firstPaid.accepted, false);
  const retryPaid = await inbox(route(orderEvent), ctx);
  assert.deepEqual(retryPaid, { accepted: true, decision: "ACCEPT" });

  failNext = true;
  const shipped = { type: "order.shipped", order: { orderId: "order-1", fulfillments: [{ shipmentId: "ship-retry" }] } };
  const firstShip = await inbox(route(shipped), ctx);
  assert.equal(firstShip.accepted, false);
  const retryShip = await inbox(route(shipped), ctx);
  assert.deepEqual(retryShip, { accepted: true });
  assert.deepEqual(await inbox(route(shipped), ctx), { accepted: true, replay: true });
  assert.equal(calls.length, 2);
});
