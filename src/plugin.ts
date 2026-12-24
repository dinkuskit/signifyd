import { pluginResponse, type PluginContext, type SandboxedPlugin, type SandboxedRouteContext } from "emdash/plugin";
import { signifydAdmin, type CaseRecord } from "./admin.js";
import { createSignifydClient } from "./client.js";
import { buildCheckoutEvent, buildFulfillmentEvent, buildSaleEvent, type JsonObject, type SignifydFulfillment, type SignifydOrder } from "./protocol.js";
import { signifydSettings } from "./settings.js";
import { parseSignifydWebhook, verifySignifydSignature } from "./webhook.js";

const PRIVATE_ROUTE = { public: false, permission: "plugins:manage" as const, methods: ["POST" as const], request: { body: "json" as const } };
const MAX_FORWARDED_BODY_BYTES = 1_048_576;

function caseCollection(ctx: PluginContext) {
  const collection = ctx.storage.cases;
  if (!collection) throw new Error("Signifyd case storage is unavailable.");
  return collection;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function stringField(value: unknown, key: string, maximum = 200): string | null {
  const field = record(value)?.[key];
  return typeof field === "string" && field.length > 0 && field.length <= maximum ? field : null;
}

function extractOrder(value: unknown): SignifydOrder | null {
  const outer = record(value);
  const candidate = record(outer?.order) ?? record(record(outer?.data)?.order) ?? outer;
  const orderId = stringField(candidate, "orderId") ?? stringField(candidate, "id");
  const purchase = record(candidate?.purchase);
  if (!orderId || !purchase || typeof purchase.currency !== "string" || typeof purchase.totalMinor !== "number") return null;
  return { ...candidate, orderId, purchase } as SignifydOrder;
}

function extractFulfillment(value: unknown): SignifydFulfillment | null {
  const outer = record(value);
  const candidate = record(outer?.order) ?? record(record(outer?.data)?.order) ?? outer;
  const orderId = stringField(candidate, "orderId") ?? stringField(candidate, "id");
  const fulfillmentItems = candidate?.fulfillments;
  if (!orderId || !Array.isArray(fulfillmentItems) || fulfillmentItems.length === 0) return null;
  return { orderId, fulfillments: fulfillmentItems } as SignifydFulfillment;
}

function eventName(value: unknown): string | null {
  const outer = record(value);
  const name = outer?.type ?? outer?.topic ?? outer?.event;
  return typeof name === "string" ? name : null;
}

function validCase(value: unknown): value is CaseRecord {
  const item = record(value);
  return item !== null
    && typeof item.orderId === "string"
    && (item.decision === "ACCEPT" || item.decision === "HOLD" || item.decision === "REJECT" || item.decision === "PENDING")
    && typeof item.updatedAt === "string"
    && typeof item.fulfillmentSubmitted === "boolean";
}

async function getCase(ctx: PluginContext, orderId: string): Promise<CaseRecord | null> {
  const value = await caseCollection(ctx).get(orderId);
  return validCase(value) ? value : null;
}

async function updateCase(
  ctx: PluginContext,
  orderId: string,
  update: (current: CaseRecord) => CaseRecord,
): Promise<CaseRecord | null> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const stored = await caseCollection(ctx).getVersioned(orderId);
    if (!stored || !validCase(stored.value)) return null;
    const next = update(stored.value);
    if (JSON.stringify(next) === JSON.stringify(stored.value)) return stored.value;
    const result = await caseCollection(ctx).compareAndSet(orderId, stored.revision, next);
    if (result.applied) return next;
  }
  throw new Error("Unable to update the stored Signifyd case.");
}

async function claimFulfillment(ctx: PluginContext, orderId: string): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const stored = await caseCollection(ctx).getVersioned(orderId);
    if (!stored || !validCase(stored.value) || stored.value.fulfillmentSubmitted) return false;
    const result = await caseCollection(ctx).compareAndSet(orderId, stored.revision, {
      ...stored.value,
      fulfillmentSubmitted: true,
      updatedAt: new Date().toISOString(),
    });
    if (result.applied) return true;
  }
  throw new Error("Unable to record Signifyd fulfillment.");
}

function decodeRawBody(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || value.length > Math.ceil(MAX_FORWARDED_BODY_BYTES / 3) * 4 + 4
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null;
  try {
    const binary = atob(value);
    if (binary.length > MAX_FORWARDED_BODY_BYTES) return null;
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return btoa(binary) === value ? bytes : null;
  } catch {
    return null;
  }
}

function webhookResponse(status: number, payload: Record<string, unknown>) {
  return pluginResponse({
    status,
    headers: { "content-type": "application/json" },
    body: { kind: "text", value: JSON.stringify(payload) },
  });
}

async function clientFor(ctx: PluginContext, apiKey: string) {
  const http = ctx.http;
  if (!http) throw new Error("Signifyd network access is unavailable.");
  return createSignifydClient(apiKey, (input, init) => http.fetch(String(input), init));
}

async function courierInbox(route: SandboxedRouteContext, ctx: PluginContext): Promise<unknown> {
  const name = eventName(route.input);
  if (name !== "order.paid" && name !== "order.shipped") return { accepted: false };
  const settings = await signifydSettings(ctx);

  if (name === "order.paid") {
    if (settings.mode === "off") return { accepted: true, screened: false };
    if (!settings.apiKey) return { accepted: false, error: "Signifyd API key is not configured." };
    const order = extractOrder(route.input);
    if (!order) return { accepted: false, error: "Order data is invalid." };
    const timestamp = new Date().toISOString();
    const initial: CaseRecord = {
      orderId: order.orderId,
      caseId: null,
      decision: "PENDING",
      score: null,
      guaranteeDisposition: null,
      updatedAt: timestamp,
      fulfillmentSubmitted: false,
    };
    const claimed = await caseCollection(ctx).compareAndSet(order.orderId, null, initial);
    if (!claimed.applied) {
      const existing = await getCase(ctx, order.orderId);
      if (!existing || existing.caseId !== null || existing.decision !== "PENDING") {
        return { accepted: true, replay: true };
      }
    }

    try {
      const client = await clientFor(ctx, settings.apiKey);
      const payload = settings.checkpoint === "checkout" ? buildCheckoutEvent(order) : buildSaleEvent(order);
      const result = settings.checkpoint === "checkout"
        ? await client.checkout(payload)
        : await client.sale(payload);
      const updated = await updateCase(ctx, order.orderId, current => ({
        ...current,
        caseId: result.caseId,
        decision: result.decision,
        score: result.score,
        guaranteeDisposition: result.guaranteeDisposition,
        updatedAt: new Date().toISOString(),
      }));
      return { accepted: true, decision: updated?.decision ?? result.decision };
    } catch {
      ctx.log.warn("Signifyd screening failed; the case remains pending.");
      return { accepted: false, error: "Signifyd screening failed." };
    }
  }

  const fulfillment = extractFulfillment(route.input);
  if (!fulfillment) return { accepted: false, error: "Fulfillment data is invalid." };
  const current = await getCase(ctx, fulfillment.orderId);
  if (!current) return { accepted: true, screened: false };
  if (current.fulfillmentSubmitted) return { accepted: true, replay: true };
  if (!settings.apiKey) return { accepted: false, error: "Signifyd API key is not configured." };

  try {
    const client = await clientFor(ctx, settings.apiKey);
    await client.fulfillment(buildFulfillmentEvent(fulfillment) as JsonObject);
    await claimFulfillment(ctx, fulfillment.orderId);
    return { accepted: true };
  } catch {
    ctx.log.warn("Signifyd fulfillment submission failed.");
    return { accepted: false, error: "Signifyd fulfillment submission failed." };
  }
}

async function webhookIngest(route: SandboxedRouteContext, ctx: PluginContext): Promise<unknown> {
  const input = record(route.input);
  const settings = await signifydSettings(ctx);
  const rawBody = decodeRawBody(input?.rawBodyBase64);
  const signature = input?.signature;
  const topic = input?.topic;
  if (!settings.apiKey || !rawBody || typeof signature !== "string" || typeof topic !== "string"
    || !await verifySignifydSignature(rawBody, signature, settings.apiKey)) {
    return webhookResponse(401, { accepted: false });
  }
  const event = parseSignifydWebhook(rawBody, topic);
  if (!event) return webhookResponse(400, { accepted: false });
  const before = await getCase(ctx, event.orderId);
  const updated = await updateCase(ctx, event.orderId, current => ({
    ...current,
    ...(event.caseId !== null && event.caseId !== current.caseId ? { caseId: event.caseId } : {}),
    ...(event.decision !== current.decision ? { decision: event.decision } : {}),
    ...(event.score !== null && event.score !== current.score ? { score: event.score } : {}),
    ...(event.guaranteeDisposition !== null && event.guaranteeDisposition !== current.guaranteeDisposition
      ? { guaranteeDisposition: event.guaranteeDisposition }
      : {}),
    ...((event.caseId !== null && event.caseId !== current.caseId)
      || event.decision !== current.decision
      || (event.score !== null && event.score !== current.score)
      || (event.guaranteeDisposition !== null && event.guaranteeDisposition !== current.guaranteeDisposition)
      ? { updatedAt: new Date().toISOString() }
      : {}),
  }));
  const changed = before !== null && updated !== null && (
    (event.caseId !== null && event.caseId !== before.caseId)
    || event.decision !== before.decision
    || (event.score !== null && event.score !== before.score)
    || (event.guaranteeDisposition !== null && event.guaranteeDisposition !== before.guaranteeDisposition)
  );
  return webhookResponse(200, { accepted: true, updated: changed });
}

async function decisionRead(route: SandboxedRouteContext, ctx: PluginContext): Promise<unknown> {
  const orderId = stringField(route.input, "orderId");
  if (!orderId) return { error: "Order ID is required." };
  const item = await getCase(ctx, orderId);
  return {
    orderId,
    decision: item?.decision ?? "UNSCREENED",
    caseId: item?.caseId ?? null,
    score: item?.score ?? null,
    guaranteeDisposition: item?.guaranteeDisposition ?? null,
  };
}

const plugin: SandboxedPlugin = {
  routes: {
    admin: {
      public: false,
      permission: "settings:manage",
      methods: ["POST"],
      request: { body: "json" },
      handler: signifydAdmin,
    },
    "courier/inbox": { ...PRIVATE_ROUTE, handler: courierInbox },
    "webhook/ingest": { ...PRIVATE_ROUTE, response: "raw", handler: webhookIngest },
    "decision/read": { ...PRIVATE_ROUTE, handler: decisionRead },
  },
};

export default plugin;
