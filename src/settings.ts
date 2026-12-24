import type { PluginContext } from "emdash/plugin";

export type ScreeningMode = "off" | "sandbox" | "live";
export type ScreeningCheckpoint = "sale" | "checkout";

export interface SignifydSettings {
  apiKey: string | null;
  mode: ScreeningMode;
  checkpoint: ScreeningCheckpoint;
}

const MODES: ScreeningMode[] = ["off", "sandbox", "live"];
const CHECKPOINTS: ScreeningCheckpoint[] = ["sale", "checkout"];

export async function signifydSettings(ctx: PluginContext): Promise<SignifydSettings> {
  const [apiKey, mode, checkpoint] = await Promise.all([
    ctx.settings.get<unknown>("apiKey"),
    ctx.settings.get<unknown>("mode"),
    ctx.settings.get<unknown>("checkpoint"),
  ]);
  return {
    apiKey: typeof apiKey === "string" && apiKey.length > 0 ? apiKey : null,
    mode: MODES.includes(mode as ScreeningMode) ? mode as ScreeningMode : "off",
    checkpoint: CHECKPOINTS.includes(checkpoint as ScreeningCheckpoint) ? checkpoint as ScreeningCheckpoint : "sale",
  };
}
