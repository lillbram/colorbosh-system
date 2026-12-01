"use server";

import { z } from "zod";
import { getCurrentUserId, requireRole } from "@/lib/auth";
import { runMiu, writeRecap, type Recap } from "@/lib/miu/agent";
import { describeMiuError, miuEnabled } from "@/lib/miu/client";
import { MAX_CONTENT, MAX_HISTORY, type ChatMessage } from "@/lib/miu/history";
import { getRecapFacts } from "@/lib/recap";

const NOT_ENABLED = "Miu belum aktif. Isi HELIPOD_AI_KEY di pengaturan server.";

const historySchema = z
  .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(MAX_CONTENT) }))
  .min(1)
  .max(MAX_HISTORY);

/** Miu chat. History lives in the browser; every call re-sends it. */
export async function askMiu(history: ChatMessage[]): Promise<{ ok: true; answer: string } | { ok: false; error: string }> {
  await requireRole("owner");
  if (!miuEnabled()) return { ok: false, error: NOT_ENABLED };
  const parsed = historySchema.safeParse(history);
  if (!parsed.success || parsed.data[parsed.data.length - 1].role !== "user") {
    return { ok: false, error: "Pertanyaan tidak valid" };
  }

  try {
    const result = await runMiu(parsed.data, await getCurrentUserId());
    if (result.ok) return { ok: true, answer: result.answer };
    return {
      ok: false,
      error:
        result.reason === "too_many_steps"
          ? "Pertanyaannya terlalu rumit. Coba pecah jadi pertanyaan lebih kecil."
          : "Jawaban kosong. Coba tanya dengan cara lain.",
    };
  } catch (err) {
    console.error("askMiu failed:", err);
    return { ok: false, error: describeMiuError(err) };
  }
}

/** "Ringkasan Harian" on the Owner dashboard. */
export async function generateRecap(): Promise<{ ok: true; recap: Recap } | { ok: false; error: string }> {
  await requireRole("owner");
  if (!miuEnabled()) return { ok: false, error: NOT_ENABLED };

  try {
    return { ok: true, recap: await writeRecap(await getRecapFacts(), await getCurrentUserId()) };
  } catch (err) {
    console.error("generateRecap failed:", err);
    return { ok: false, error: describeMiuError(err) };
  }
}
