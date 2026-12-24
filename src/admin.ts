import type { Block, BlockResponse } from "@emdash-cms/blocks/server";
import type { PluginContext, SandboxedRouteContext } from "emdash/plugin";
import type { Decision } from "./protocol.js";
import { signifydSettings, type ScreeningCheckpoint, type ScreeningMode } from "./settings.js";

export interface CaseRecord {
  orderId: string;
  caseId: string | null;
  decision: Decision;
  score: number | null;
  guaranteeDisposition: string | null;
  updatedAt: string;
  fulfillmentSubmitted: boolean;
}

function caseCollection(ctx: PluginContext) {
  const collection = ctx.storage.cases;
  if (!collection) throw new Error("Signifyd case storage is unavailable.");
  return collection;
}

const header = (text: string): Block => ({ type: "header", text });
const section = (text: string): Block => ({ type: "section", text });
const context = (text: string): Block => ({ type: "context", text });

function isCaseRecord(value: unknown): value is CaseRecord {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Partial<CaseRecord>;
  return typeof item.orderId === "string"
    && (item.decision === "ACCEPT" || item.decision === "HOLD" || item.decision === "REJECT" || item.decision === "PENDING")
    && typeof item.updatedAt === "string";
}

async function recentCases(ctx: PluginContext): Promise<CaseRecord[]> {
  const page = await caseCollection(ctx).query({ orderBy: { updatedAt: "desc" }, limit: 20 });
  return page.items.map(item => item.data).filter(isCaseRecord);
}

export async function signifydAdmin(route: SandboxedRouteContext, ctx: PluginContext): Promise<BlockResponse> {
  if (route.ui?.surface !== "admin-page" || typeof route.user?.role !== "number" || route.user.role < 50) {
    return {
      blocks: [{ type: "banner", variant: "error", title: "Signifyd settings are for Administrators", description: "Ask a site Administrator to manage fraud screening." }],
    };
  }

  const input = typeof route.input === "object" && route.input !== null
    ? route.input as Record<string, unknown>
    : {};
  const settings = await signifydSettings(ctx);
  let toast: BlockResponse["toast"];
  if (input.type === "form_submit" && input.action_id === "save_signifyd" && typeof input.values === "object" && input.values !== null) {
    const values = input.values as Record<string, unknown>;
    const mode = values.mode;
    const checkpoint = values.checkpoint;
    const apiKey = values.apiKey;
    if ((mode === "off" || mode === "sandbox" || mode === "live")
      && (checkpoint === "sale" || checkpoint === "checkout")
      && (apiKey === undefined || apiKey === "" || (typeof apiKey === "string" && apiKey.length <= 4096))) {
      await Promise.all([
        ctx.settings.set("mode", mode),
        ctx.settings.set("checkpoint", checkpoint),
        ...(typeof apiKey === "string" && apiKey.length > 0 ? [ctx.settings.set("apiKey", apiKey)] : []),
      ]);
      toast = { message: "Signifyd settings saved.", type: "success" };
    } else {
      toast = { message: "Settings were not saved. Check the mode, checkpoint, and API key.", type: "error" };
    }
  }

  const [saved, cases] = await Promise.all([signifydSettings(ctx), recentCases(ctx)]);
  const modeLabel: Record<ScreeningMode, string> = { off: "Off", sandbox: "Sandbox", live: "Live" };
  const blocks: Block[] = [
    header("Signifyd"),
    context("Fraud screening and chargeback protection for orders on this store."),
    { type: "stats", items: [{ label: "Screening mode", value: modeLabel[saved.mode] }, { label: "API key", value: saved.apiKey ? "Configured" : "Not configured" }] },
    { type: "form", block_id: "signifyd-settings", fields: [
      { type: "text_input", action_id: "apiKey", label: "Signifyd API key", placeholder: saved.apiKey ? "Leave blank to keep the saved key" : "Enter an API key" },
      { type: "select", action_id: "mode", label: "Screening mode", options: [
        { label: "Off", value: "off" }, { label: "Sandbox", value: "sandbox" }, { label: "Live", value: "live" },
      ], initial_value: saved.mode },
      { type: "select", action_id: "checkpoint", label: "Screening checkpoint", options: [
        { label: "Sale", value: "sale" }, { label: "Checkout", value: "checkout" },
      ], initial_value: saved.checkpoint as ScreeningCheckpoint },
    ], submit: { label: "Save settings", action_id: "save_signifyd" } },
    header("Webhook setup"),
    section("Forward Signifyd webhook requests to the private webhook/ingest plugin route with the exact raw request body, SIGNIFYD-SEC-HMAC-SHA256 signature, and X-Signifyd-Topic header. The API key remains encrypted in plugin settings."),
    header("Recent screened orders"),
    { type: "table", page_action_id: "none", empty_text: "Screened orders will appear here.", columns: [
      { key: "orderId", label: "Order ID" }, { key: "caseId", label: "Case ID" },
      { key: "decision", label: "Decision" }, { key: "score", label: "Score" }, { key: "updatedAt", label: "Updated" },
    ], rows: cases.map(item => ({
      orderId: item.orderId,
      caseId: item.caseId ?? "-",
      decision: item.decision,
      score: item.score === null ? "-" : String(item.score),
      updatedAt: item.updatedAt,
    })) },
  ];
  return { blocks, ...(toast ? { toast } : {}) };
}
