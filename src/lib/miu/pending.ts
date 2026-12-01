import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "@/db";
import { miuPending } from "@/db/schema";
import type { Payload } from "@/lib/miu/plan";

export const PENDING_MINUTES = 30;

export async function savePending(userId: string, payload: Payload): Promise<string> {
  const [row] = await db.insert(miuPending).values({ userId, payload }).returning({ id: miuPending.id });
  return row.id;
}

/** The payload of a card that can still be confirmed, without claiming it. */
export async function readPending(id: string, userId: string): Promise<Payload | null> {
  const [row] = await db
    .select({ payload: miuPending.payload })
    .from(miuPending)
    .where(
      and(
        eq(miuPending.id, id),
        eq(miuPending.userId, userId),
        eq(miuPending.status, "pending"),
        gt(miuPending.createdAt, sql`now() - make_interval(mins => ${PENDING_MINUTES})`)
      )
    );
  return row ? (row.payload as Payload) : null;
}

/**
 * Moves a pending row to `to` in one statement, so a double click or an old
 * card can never run twice. Returns the payload only to the caller that won.
 */
export async function claimPending(id: string, userId: string, to: "processing" | "cancelled"): Promise<Payload | null> {
  const [row] = await db
    .update(miuPending)
    .set({ status: to })
    .where(
      and(
        eq(miuPending.id, id),
        eq(miuPending.userId, userId),
        eq(miuPending.status, "pending"),
        gt(miuPending.createdAt, sql`now() - make_interval(mins => ${PENDING_MINUTES})`)
      )
    )
    .returning({ payload: miuPending.payload });
  return row ? (row.payload as Payload) : null;
}

export async function finishPending(id: string, status: "done" | "failed", result: string) {
  await db.update(miuPending).set({ status, result }).where(eq(miuPending.id, id));
}
