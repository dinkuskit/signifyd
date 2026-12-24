import {
  SIGNIFYD_API_BASE,
  SIGNIFYD_EVENT_PATHS,
  normalizeDecision,
  type JsonObject,
} from "./protocol.ts";

export interface SignifydResult {
  decision: ReturnType<typeof normalizeDecision>;
  caseId: string | null;
  score: number | null;
  guaranteeDisposition: string | null;
  response: unknown;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function encodeBasicAuth(apiKey: string): string {
  const bytes = new TextEncoder().encode(`${apiKey}:`);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return `Basic ${btoa(binary)}`;
}

export class SignifydClient {
  private readonly authorization: string;
  private readonly fetcher: FetchLike;
  private readonly timeoutMs: number;

  constructor(
    apiKey: string,
    fetcher: FetchLike = fetch,
    timeoutMs = 8_000,
  ) {
    if (!apiKey || apiKey.length > 4096) throw new TypeError("A valid Signifyd API key is required.");
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
      throw new TypeError("Timeout must be between 1 and 30000 milliseconds.");
    }
    this.authorization = encodeBasicAuth(apiKey);
    this.fetcher = fetcher;
    this.timeoutMs = timeoutMs;
  }

  checkout(payload: JsonObject): Promise<SignifydResult> {
    return this.post(SIGNIFYD_EVENT_PATHS.checkout, payload);
  }

  sale(payload: JsonObject): Promise<SignifydResult> {
    return this.post(SIGNIFYD_EVENT_PATHS.sale, payload);
  }

  fulfillment(payload: JsonObject): Promise<SignifydResult> {
    return this.post(SIGNIFYD_EVENT_PATHS.fulfillment, payload);
  }

  private async post(path: string, payload: JsonObject): Promise<SignifydResult> {
    let response: Response;
    try {
      response = await this.fetcher(`${SIGNIFYD_API_BASE}${path}`, {
        method: "POST",
        headers: {
          authorization: this.authorization,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new Error("Signifyd request failed before a response was received.");
    }
    if (!response.ok) throw new Error(`Signifyd request failed with status ${response.status}.`);
    if (response.status === 204) {
      return { decision: "PENDING", caseId: null, score: null, guaranteeDisposition: null, response: null };
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new Error("Signifyd returned an invalid response.");
    }
    if (typeof body !== "object" || body === null) {
      return { decision: "PENDING", caseId: null, score: null, guaranteeDisposition: null, response: body };
    }
    const result = body as Record<string, unknown>;
    const decision = normalizeDecision(body);
    const caseId = typeof result.caseId === "string" || typeof result.caseId === "number"
      ? String(result.caseId)
      : null;
    const score = typeof result.score === "number" && Number.isFinite(result.score) ? result.score : null;
    const guarantee = result.guaranteeDisposition;
    return {
      decision,
      caseId,
      score,
      guaranteeDisposition: typeof guarantee === "string" ? guarantee : null,
      response: body,
    };
  }
}

export function createSignifydClient(apiKey: string, fetcher?: FetchLike, timeoutMs?: number): SignifydClient {
  return new SignifydClient(apiKey, fetcher, timeoutMs);
}
