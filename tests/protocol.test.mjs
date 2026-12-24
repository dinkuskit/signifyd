import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCheckoutEvent,
  buildFulfillmentEvent,
  buildSaleEvent,
  minorUnitsToDecimal,
  normalizeDecision,
} from "../src/protocol.ts";

const order = {
  orderId: "order-17",
  purchase: {
    orderChannel: "WEB",
    currency: "USD",
    totalMinor: 1299,
    products: [],
  },
};

test("checkout and sale builders produce Signifyd v3 purchase events", () => {
  for (const builder of [buildCheckoutEvent, buildSaleEvent]) {
    const event = builder(order);
    assert.equal(event.orderId, "order-17");
    assert.deepEqual(event.purchase, {
      orderChannel: "WEB",
      currency: "USD",
      products: [],
      totalPrice: 12.99,
    });
    assert.equal("totalMinor" in event.purchase, false);
  }
});

test("fulfillment builder requires order ID and shipment data", () => {
  assert.deepEqual(buildFulfillmentEvent({
    orderId: "order-17",
    fulfillments: [{ shipmentId: "shipment-1" }],
  }), {
    orderId: "order-17",
    fulfillments: [{ shipmentId: "shipment-1" }],
  });
  assert.throws(() => buildFulfillmentEvent({ orderId: "", fulfillments: [] }), /Order ID/);
});

test("minor units convert exactly for two-, zero-, and three-digit currencies", () => {
  assert.equal(minorUnitsToDecimal(1299, "USD"), "12.99");
  assert.equal(minorUnitsToDecimal(0, "USD"), "0.00");
  assert.equal(minorUnitsToDecimal(1299, "JPY"), "1299");
  assert.equal(minorUnitsToDecimal(1234, "KWD"), "1.234");
});

test("minor-unit validation errors do not include sensitive input", () => {
  assert.throws(() => minorUnitsToDecimal(-1299, "USD"), error => {
    assert.equal(error.message.includes("1299"), false);
    return error instanceof TypeError;
  });
  assert.throws(() => buildSaleEvent({
    orderId: "private-shopper@example.test",
    purchase: { currency: "usd", totalMinor: 1299 },
  }), error => {
    assert.equal(error.message.includes("private-shopper"), false);
    return error instanceof TypeError;
  });
});

test("decision normalization reads checkpoint action and coverage requests", () => {
  assert.equal(normalizeDecision({ decision: { checkpointAction: "ACCEPT" } }), "ACCEPT");
  assert.equal(normalizeDecision({ coverageRequests: [{ checkpointAction: "HOLD" }] }), "HOLD");
  assert.equal(normalizeDecision({ decision: { checkpointAction: "unknown" } }), "PENDING");
});
