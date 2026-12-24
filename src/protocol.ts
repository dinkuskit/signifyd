export type JsonValue = string | number | boolean | null | JsonObject | JsonValue[];
export interface JsonObject { [key: string]: JsonValue }

export type Decision = "ACCEPT" | "HOLD" | "REJECT" | "PENDING";

export interface SignifydPurchase extends JsonObject {
  currency: string;
  totalMinor: number;
}

export interface SignifydOrder extends JsonObject {
  orderId: string;
  purchase: SignifydPurchase;
}

export interface SignifydFulfillment extends JsonObject {
  orderId: string;
  fulfillments: JsonValue[];
}

const EVENT_PATHS = {
  checkout: "/orders/events/checkouts",
  sale: "/orders/events/sales",
  fulfillment: "/orders/events/fulfillments",
} as const;

export const SIGNIFYD_API_BASE = "https://api.signifyd.com/v3";
export const SIGNIFYD_EVENT_PATHS = EVENT_PATHS;

export function minorUnitsToDecimal(amount: number, currency: string): string {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new TypeError("Amount must be a non-negative safe integer.");
  }
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new TypeError("Currency must be an uppercase ISO 4217 code.");
  }

  let fractionDigits: number | undefined;
  try {
    fractionDigits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits;
  } catch {
    throw new TypeError("Currency is not supported.");
  }
  if (fractionDigits === undefined) throw new TypeError("Currency precision is unavailable.");

  const scale = 10n ** BigInt(fractionDigits);
  const minor = BigInt(amount);
  const whole = minor / scale;
  if (fractionDigits === 0) return whole.toString();
  const fraction = (minor % scale).toString().padStart(fractionDigits, "0");
  return `${whole}.${fraction}`;
}

function assertOrder(order: SignifydOrder): void {
  if (typeof order.orderId !== "string" || order.orderId.trim().length === 0 || order.orderId.length > 200) {
    throw new TypeError("Order ID is required and must be 200 characters or fewer.");
  }
  if (typeof order.purchase !== "object" || order.purchase === null || Array.isArray(order.purchase)) {
    throw new TypeError("Purchase details are required.");
  }
  if (typeof order.purchase.currency !== "string" || typeof order.purchase.totalMinor !== "number") {
    throw new TypeError("Purchase currency and total are required.");
  }
}

function buildOrderEvent(order: SignifydOrder): JsonObject {
  assertOrder(order);
  const { totalMinor, ...purchase } = order.purchase;
  return {
    ...order,
    purchase: {
      ...purchase,
      totalPrice: Number(minorUnitsToDecimal(totalMinor, order.purchase.currency)),
    },
  };
}

export function buildCheckoutEvent(order: SignifydOrder): JsonObject {
  return buildOrderEvent(order);
}

export function buildSaleEvent(order: SignifydOrder): JsonObject {
  return buildOrderEvent(order);
}

export function buildFulfillmentEvent(event: SignifydFulfillment): JsonObject {
  if (typeof event.orderId !== "string" || event.orderId.trim().length === 0 || event.orderId.length > 200) {
    throw new TypeError("Order ID is required and must be 200 characters or fewer.");
  }
  if (!Array.isArray(event.fulfillments) || event.fulfillments.length === 0) {
    throw new TypeError("At least one fulfillment is required.");
  }
  return event;
}

function decisionFrom(value: unknown): Decision | null {
  if (typeof value !== "string") return null;
  const normalized = value.toUpperCase();
  return normalized === "ACCEPT" || normalized === "HOLD" || normalized === "REJECT" || normalized === "PENDING"
    ? normalized
    : null;
}

export function normalizeDecision(response: unknown): Decision {
  if (typeof response !== "object" || response === null) return "PENDING";
  const record = response as Record<string, unknown>;
  const decision = typeof record.decision === "object" && record.decision !== null
    ? record.decision as Record<string, unknown>
    : null;
  const action = decisionFrom(decision?.checkpointAction);
  if (action) return action;

  if (Array.isArray(record.coverageRequests)) {
    for (const request of record.coverageRequests) {
      if (typeof request !== "object" || request === null) continue;
      const coverage = request as Record<string, unknown>;
      const coverageDecision = typeof coverage.decision === "object" && coverage.decision !== null
        ? coverage.decision as Record<string, unknown>
        : null;
      const normalized = decisionFrom(coverageDecision?.checkpointAction ?? coverage.checkpointAction ?? coverage.status);
      if (normalized) return normalized;
    }
  }
  return "PENDING";
}
