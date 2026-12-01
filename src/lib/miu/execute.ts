/**
 * Saves a confirmed proposal by calling the same Server Actions as the app's
 * own buttons, so validation, month lock, stock rules and audit all apply.
 * Server-only; the caller has already checked the owner and claimed the row.
 */
import { confirmCashTransaction } from "@/app/(dashboard)/cash-flow/receipt/actions";
import { createManualCashTransaction, editManualCashTransaction } from "@/app/(dashboard)/cash-flow/actions";
import { cancelPosOrder, cancelSalesEntry, createManualSale, createPosOrder } from "@/app/(dashboard)/sales/actions";
import { addStockIn, confirmOpname, setOpeningStock } from "@/app/(dashboard)/stock/actions";
import { db } from "@/db";
import { formatIDR } from "@/lib/format";
import { lockedMonthError } from "@/lib/month-lock";
import type { CashFields, Payload } from "@/lib/miu/plan";
import { loadCashRow, loadSaleLines } from "@/lib/miu/write-tools";
import { todayJakarta } from "@/lib/period";
import { getProductStock } from "@/lib/stock";

export type Outcome = { ok: boolean; message: string };

const fail = (message: string): Outcome => ({ ok: false, message });
const done = (message: string): Outcome => ({ ok: true, message });

function form(fields: Record<string, string | number>) {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, String(v));
  return data;
}

const cashForm = (f: CashFields) =>
  form({ txnDate: f.date, accountId: f.accountId, direction: f.direction, amount: f.amount, categoryId: f.categoryId ?? "", description: f.description });

async function stockLine(items: { productId: string; productName: string }[]) {
  const parts: string[] = [];
  for (const i of items) parts.push(`${i.productName} ${Math.max(0, await getProductStock(db, i.productId))} pcs`);
  return `Stok sekarang: ${parts.join(", ")}.`;
}

export async function executeProposal(p: Payload): Promise<Outcome> {
  switch (p.kind) {
    case "sale": {
      let result: { error?: string };
      if (p.items.length === 1) {
        const [item] = p.items;
        result = await createManualSale(
          form({
            entryDate: p.date,
            channelId: p.channelId,
            productId: item.productId,
            qty: item.qty,
            grossAmount: item.qty * item.unitPrice,
            discount: p.discount,
            orderRef: "",
            buyerNote: p.note,
          })
        );
      } else {
        // The cashier action always books today.
        if (p.date !== todayJakarta()) return fail("Hari sudah berganti. Minta Miu menyiapkannya lagi.");
        result = await createPosOrder(
          form({
            channelId: p.channelId,
            buyerNote: p.note,
            itemsJson: JSON.stringify(p.items.map((i) => ({ productId: i.productId, qty: i.qty, unitPrice: i.unitPrice }))),
          })
        );
      }
      if (result.error) return fail(result.error);
      const total = p.items.reduce((s, i) => s + i.qty * i.unitPrice, 0) - p.discount;
      return done(`Penjualan ${formatIDR(total)} tersimpan. ${await stockLine(p.items)}`);
    }

    case "sale_cancel": {
      // Re-check against the database: the card may be older than the data.
      const lines = await loadSaleLines(p.rows[0].id);
      const active = lines.filter((l) => !l.isDeleted);
      const same = p.rows.every((r) => active.some((l) => l.id === r.id && l.qty === r.qty));
      const planned = new Set(p.rows.map((r) => r.id));
      const total = active.filter((l) => planned.has(l.id)).reduce((s, l) => s + l.gross - l.discount, 0);
      if (!same || Math.round(total) !== p.amount || (p.orderRef && active.length !== p.rows.length)) {
        return fail("Penjualan sudah berubah sejak kartu dibuat. Minta Miu menyiapkannya lagi.");
      }
      const result = p.orderRef ? await cancelPosOrder(p.orderRef) : await cancelSalesEntry(p.rows[0].id);
      if (result.error) return fail(result.error);
      const stocked = p.rows.flatMap((r) => (r.productId ? [{ productId: r.productId, productName: r.productName }] : []));
      return done(`Penjualan ${formatIDR(p.amount)} dibatalkan.${stocked.length ? ` ${await stockLine(stocked)}` : ""}`);
    }

    case "stock_in": {
      const result = await addStockIn(form({ productId: p.productId, qty: p.qty, movementDate: p.date, note: p.note }));
      if (result.error) return fail(result.error);
      return done(`Stok masuk tersimpan. ${await stockLine([p])}`);
    }

    case "stock_opening": {
      const result = await setOpeningStock(p.productId, p.qty, p.date);
      if (result.error) return fail(result.error);
      return done(`Stok awal tersimpan. ${await stockLine([p])}`);
    }

    case "stock_count": {
      for (const c of p.counts) {
        if ((await getProductStock(db, c.productId)) !== c.expected) {
          return fail(`Stok ${c.productName} sudah berubah sejak kartu dibuat. Minta Miu menyiapkannya lagi.`);
        }
      }
      const result = await confirmOpname({ date: p.date, counts: p.counts.map((c) => ({ productId: c.productId, physical: c.physical })) });
      if (result.error) return fail(result.error);
      return done(`Koreksi stok tersimpan. ${await stockLine(p.counts)}`);
    }

    case "cash_new": {
      const result = await createManualCashTransaction(cashForm(p));
      if (result.error) return fail(result.error);
      return done(`Transaksi ${formatIDR(p.amount)} tersimpan di Arus Kas.`);
    }

    case "cash_edit": {
      const row = await loadCashRow(p.id);
      if (!row) return fail("Transaksi sudah tidak ada.");
      const b = p.before;
      const unchanged =
        row.date === b.date &&
        row.accountId === b.accountId &&
        row.direction === b.direction &&
        row.amount === b.amount &&
        row.categoryId === b.categoryId &&
        row.description === b.description;
      if (!unchanged) return fail("Transaksi sudah berubah sejak kartu dibuat. Minta Miu menyiapkannya lagi.");
      const result = await editManualCashTransaction(p.id, cashForm(p.after));
      if (result.error) return fail(result.error);
      return done("Transaksi berhasil diubah.");
    }

    case "cash_confirm": {
      const row = await loadCashRow(p.id);
      if (!row || row.status !== "draft" || row.amount !== p.amount || row.date !== p.date) {
        return fail("Transaksi sudah berubah atau sudah dikonfirmasi.");
      }
      // confirmCashTransaction has no month-lock check of its own.
      const lock = await lockedMonthError([row.date], "konfirmasi transaksi kas");
      if (lock) return fail(lock);
      const result = await confirmCashTransaction(p.id);
      if (result.error) return fail(result.error);
      return done("Transaksi ditandai sudah dicek.");
    }
  }
}
