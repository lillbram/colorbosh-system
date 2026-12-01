import OpenAI from "openai";

/**
 * Server-only client for the Helipod AI Gateway (OpenAI-compatible), used by
 * the Miu agent. Never import this from a Client Component: the key must not
 * reach the browser.
 */
export const HELIPOD_BASE_URL = "https://ai.helipod.io/v1";

/** Daily chat, actions and screenshots. */
export const MIU_MODEL = process.env.MIU_MODEL || "qwen3.8-flash";
/** Report insights. */
export const MIU_INSIGHT_MODEL = process.env.MIU_INSIGHT_MODEL || "qwen3.7-plus";

/** Reasoning tokens count as output, so a small cap can leave the visible answer empty. */
export const MIU_MAX_TOKENS = 4000;

export function miuEnabled(): boolean {
  return !!process.env.HELIPOD_AI_KEY;
}

export function getMiuClient(): OpenAI {
  const apiKey = process.env.HELIPOD_AI_KEY;
  if (!apiKey) throw new Error("HELIPOD_AI_KEY belum diisi");
  return new OpenAI({ baseURL: HELIPOD_BASE_URL, apiKey, timeout: 50_000, maxRetries: 2 });
}

/** Message safe to show to the user. Log the original error on the server. */
export function describeMiuError(err: unknown): string {
  const status = err instanceof OpenAI.APIError ? err.status : undefined;
  if (status === 401) return "Kunci AI tidak valid. Periksa HELIPOD_AI_KEY.";
  if (status === 402) return "Saldo AI habis. Isi ulang di Helipod.";
  if (status === 403) return "Batas pemakaian bulanan kunci AI sudah tercapai.";
  if (status === 404 || status === 410) return "Model AI tidak tersedia. Periksa pengaturan model.";
  if (status === 429) return "Terlalu banyak permintaan. Coba lagi sebentar lagi.";
  return "Miu belum bisa menjawab. Coba lagi nanti.";
}
