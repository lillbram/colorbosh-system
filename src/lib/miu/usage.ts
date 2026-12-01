import { db } from "@/db";
import { writeAuditLog } from "@/lib/audit";
import type { TokenUsage } from "@/lib/miu/loop";

/** Only token counts are stored — never questions, answers or images. */
export async function logUsage(userId: string | null, feature: string, usage: TokenUsage) {
  if (!userId) return;
  try {
    for (const [model, tokens] of Object.entries(usage)) {
      await writeAuditLog(db, {
        entityType: "ai_usage",
        entityId: userId,
        action: "create",
        actorId: userId,
        diff: { feature, model, ...tokens },
      });
    }
  } catch {
    // Usage logging must never break the feature.
  }
}
