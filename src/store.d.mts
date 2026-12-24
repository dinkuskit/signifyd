export declare const SIGNIFYD_SCRIPT_URL: "https://cdn-scripts.signifyd.com/api/script-tag.js";
export declare function signifydScriptAttrs(sessionId: string): {
  src: string;
  async: true;
  "data-order-session-id": string;
};
export declare function createSignifydSessionId(): string;
export interface SignifydWebhookHeaders {
  signature: string | null;
  topic: string | null;
}
export declare function readSignifydWebhookHeaders(headers: Headers): SignifydWebhookHeaders;
