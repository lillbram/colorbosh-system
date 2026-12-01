import { and, eq, inArray, ne, or } from "drizzle-orm";
import type { db } from "@/db";
import { salesEntries, salesReturns } from "@/db/schema";
import { reverseSaleOut } from "@/lib/stock";

type Tx = typeof db;

/**
 * Soft-deletes active sales rows and puts their stock back, exactly once.
 * Refuses rows with a return: the return already moved the stock back, so a
 * cancel would add it a second time. Call inside a transaction.
 */
export async function markCancelled(tx: Tx, ids: string[], actorId: string | null, date: string) {
  const rows = ids.length
    ? await tx
        .select({
          id: salesEntries.id,
          isReturned: salesEntries.isReturned,
          orderRef: salesEntries.orderRef,
          productId: salesEntries.productId,
        })
        .from(salesEntries)
        .where(and(inArray(salesEntries.id, ids), eq(salesEntries.isDeleted, false)))
    : [];
  if (rows.length === 0) throw new Error("Penjualan tidak ditemukan atau sudah dibatalkan");
  if (rows.some((r) => r.isReturned)) throw new Error("Penjualan yang sudah diretur tidak bisa dibatalkan");

  // Returns linked by row, or imported from TikTok and linked by order number + product.
  const linked = or(
    inArray(salesReturns.salesEntryId, rows.map((r) => r.id)),
    ...rows.flatMap((r) =>
      r.orderRef && r.productId
        ? [and(eq(salesReturns.externalOrderId, r.orderRef), eq(salesReturns.productId, r.productId))]
        : []
    )
  );
  const [hasReturn] = await tx
    .select({ id: salesReturns.id })
    .from(salesReturns)
    .where(and(eq(salesReturns.isDeleted, false), ne(salesReturns.status, "rejected"), linked))
    .limit(1);
  if (hasReturn) throw new Error("Penjualan ini punya retur. Hapus returnya dulu sebelum membatalkan.");

  // Conditional update: if two requests race, only one gets the rows back.
  const cancelled = await tx
    .update(salesEntries)
    .set({ isDeleted: true })
    .where(and(inArray(salesEntries.id, rows.map((r) => r.id)), eq(salesEntries.isDeleted, false)))
    .returning({ id: salesEntries.id });
  if (cancelled.length === 0) throw new Error("Penjualan sudah dibatalkan");
  await reverseSaleOut(tx, cancelled.map((r) => r.id), date, actorId);
}
