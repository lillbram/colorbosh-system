"use server";

import { z } from "zod";
import { db } from "@/db";
import { writeAuditLog } from "@/lib/audit";
import { getCurrentUserId, requireRole } from "@/lib/auth";
import { runMiu, writeRecap, type Recap } from "@/lib/miu/agent";
import { describeMiuError, miuEnabled } from "@/lib/miu/client";
import { executeProposal } from "@/lib/miu/execute";
import { MAX_CONTENT, MAX_HISTORY, type ChatMessage } from "@/lib/miu/history";
import { claimPending, finishPending, readPending, savePending } from "@/lib/miu/pending";
import { amountMatches, type Card } from "@/lib/miu/plan";
import { getRecapFacts } from "@/lib/recap";

const NOT_ENABLED = "Miu belum aktif. Isi HELIPOD_AI_KEY di pengaturan server.";

const historySchema = z
  .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(MAX_CONTENT) }))
  .min(1)
  .max(MAX_HISTORY);

export type PendingCard = { id: string; card: Card };

/** Miu chat. History lives in the browser; every call re-sends it. */
export async function askMiu(
  history: ChatMessage[]
): Promise<{ ok: true; answer: string; cards: PendingCard[] } | { ok: false; error: string }> {
  await requireRole("owner");
  if (!miuEnabled()) return { ok: false, error: NOT_ENABLED };
  const parsed = historySchema.safeParse(history);
  if (!parsed.success || parsed.data[parsed.data.length - 1].role !== "user") {
    return { ok: false, error: "Pertanyaan tidak valid" };
  }
  const userId = await getCurrentUserId();
  if (!userId) return { ok: false, error: "Sesi berakhir. Masuk lagi." };

  let result: Awaited<ReturnType<typeof runMiu>>;
  try {
    result = await runMiu(parsed.data, userId);
  } catch (err) {
    console.error("askMiu failed:", err);
    return { ok: false, error: describeMiuError(err) };
  }
  if (!result.ok && result.proposals.length === 0) {
    return {
      ok: false,
      error:
        result.reason === "too_many_steps"
          ? "Pertanyaannya terlalu rumit. Coba pecah jadi pertanyaan lebih kecil."
          : "Jawaban kosong. Coba tanya dengan cara lain.",
    };
  }

  const cards: PendingCard[] = [];
  try {
    for (const p of result.proposals) cards.push({ id: await savePending(userId, p.payload), card: p.card });
  } catch (err) {
    console.error("savePending failed:", err);
    return { ok: false, error: "Usulan tidak bisa disiapkan. Pastikan supabase/miu.sql sudah dijalankan." };
  }
  return { ok: true, answer: result.ok ? result.answer : "Cek usulan di bawah, lalu tekan Konfirmasi.", cards };
}

const idSchema = z.string().uuid();
const GONE = "Usulan ini sudah diproses atau kedaluwarsa (30 menit). Minta Miu menyiapkannya lagi.";

/** "Konfirmasi" on a Miu card: the only path where Miu's proposals are saved. */
export async function confirmMiu(id: string, typedAmount = ""): Promise<{ ok: boolean; message: string; retry?: boolean }> {
  await requireRole("owner");
  const userId = await getCurrentUserId();
  if (!userId || !idSchema.safeParse(id).success) return { ok: false, message: GONE };

  // Checked here, not only in the browser, before the card is used up.
  const waiting = await readPending(id, userId);
  if (!waiting) return { ok: false, message: GONE };
  if (waiting.kind === "sale_cancel" && !amountMatches(String(typedAmount), waiting.amount)) {
    return { ok: false, retry: true, message: "Nominal yang diketik tidak sama dengan di kartu." };
  }

  const payload = await claimPending(id, userId, "processing");
  if (!payload) return { ok: false, message: GONE };

  let outcome: { ok: boolean; message: string };
  try {
    outcome = await executeProposal(payload);
  } catch (err) {
    console.error("confirmMiu failed:", err);
    outcome = { ok: false, message: "Gagal menyimpan. Cek dulu di menu terkait sebelum mencoba lagi." };
  }
  try {
    await finishPending(id, outcome.ok ? "done" : "failed", outcome.message);
    if (outcome.ok) {
      await writeAuditLog(db, { entityType: "miu_action", entityId: id, action: payload.kind === "sale_cancel" ? "delete" : "create", actorId: userId, diff: payload });
    }
  } catch (err) {
    // The record itself is already saved; don't report it as a failure.
    console.error("confirmMiu bookkeeping failed:", err);
  }
  return outcome;
}

export async function cancelMiu(id: string): Promise<{ ok: boolean; message: string }> {
  await requireRole("owner");
  const userId = await getCurrentUserId();
  if (!userId || !idSchema.safeParse(id).success) return { ok: false, message: GONE };
  return (await claimPending(id, userId, "cancelled"))
    ? { ok: true, message: "Dibatalkan, tidak ada yang disimpan." }
    : { ok: false, message: GONE };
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
