/**
 * Order-export parsing shared by the "Impor Penjualan" page and Miu. Pure.
 */
import { parseMoney } from "./brimo-statement";
import { parseJakartaDateTime } from "./tiktok-returns";

export type FieldKey = "orderRef" | "entryDate" | "sku" | "qty" | "grossAmount";
export type Mapping = Record<FieldKey, string>;

const AUTO_DETECT: Record<FieldKey, string[]> = {
  orderRef: ["order id", "order_id", "no order", "order number", "no. pesanan", "id pesanan"],
  entryDate: ["order date", "tanggal", "date", "created time", "waktu pesanan dibuat", "waktu dibuat"],
  sku: ["sku", "seller sku", "sku induk", "sku reference no.", "sku penjual"],
  qty: ["qty", "quantity", "jumlah"],
  grossAmount: ["total", "amount", "total harga produk", "order amount", "harga"],
};

// TikTok Seller Center order export — column names are fixed, so one click maps them all.
// Gross = price after seller discount (what the buyer actually paid for the item).
const TIKTOK_PRESET: Record<FieldKey, string[]> = {
  orderRef: ["order id", "id pesanan"],
  entryDate: ["created time", "waktu dibuat", "waktu pesanan dibuat"],
  sku: ["seller sku", "sku penjual"],
  qty: ["quantity", "jumlah"],
  grossAmount: ["sku subtotal after discount", "subtotal sku setelah diskon", "subtotal setelah diskon penjual"],
};
const STATUS_COLUMNS = ["order status", "status pesanan"];
const CANCELLED = /cancel|batal/i;
const FIELDS = Object.keys(TIKTOK_PRESET) as FieldKey[];

function detect(headers: string[], candidates: string[]): string {
  return headers.find((h) => candidates.includes(h.toLowerCase().trim())) ?? "";
}

/** The TikTok mapping when every preset column is present, otherwise a best guess. */
export function detectMapping(headers: string[]): { mapping: Mapping; tiktok: boolean } {
  const build = (source: Record<FieldKey, string[]>) =>
    Object.fromEntries(FIELDS.map((f) => [f, detect(headers, source[f])])) as Mapping;
  const preset = build(TIKTOK_PRESET);
  return Object.values(preset).every(Boolean) ? { mapping: preset, tiktok: true } : { mapping: build(AUTO_DETECT), tiktok: false };
}

export function normalizeDate(value: string): string {
  // TikTok exports dd/MM/yyyy HH:mm:ss (Jakarta); `new Date()` would read it as MM/dd.
  const jakarta = parseJakartaDateTime(value);
  if (jakarta) return jakarta.slice(0, 10);
  const d = new Date(value);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return "";
}

export type OrderRow = {
  orderRef: string;
  entryDate: string;
  productId: string | undefined;
  qty: number;
  grossAmount: number;
  skuValue: string;
  valid: boolean;
  cancelled: boolean;
};

export function resolveOrderRows(
  records: Record<string, unknown>[],
  mapping: Mapping,
  skuToProductId: Map<string, string>,
  headers: string[],
  skipCancelled: boolean
): OrderRow[] {
  if (FIELDS.some((f) => !mapping[f])) return [];
  const statusCol = detect(headers, STATUS_COLUMNS);
  return records.map((row) => {
    const skuValue = String(row[mapping.sku] ?? "").toLowerCase().trim();
    const productId = skuToProductId.get(skuValue);
    const entryDate = normalizeDate(String(row[mapping.entryDate] ?? ""));
    const qty = Number(row[mapping.qty]);
    const grossAmount = parseMoney(row[mapping.grossAmount]) ?? 0;
    const orderRef = String(row[mapping.orderRef] ?? "").trim();
    const cancelled = skipCancelled && statusCol !== "" && CANCELLED.test(String(row[statusCol] ?? ""));

    const valid = Boolean(productId) && Boolean(entryDate) && qty > 0 && orderRef !== "" && !cancelled;

    return { orderRef, entryDate, productId, qty, grossAmount, skuValue, valid, cancelled };
  });
}

export type ImportOrder = { orderRef: string; entryDate: string; productId: string; qty: number; grossAmount: number };

/**
 * One order can list the same product on several SKU lines; the database keeps one row
 * per (channel, order, product), so merge them here instead of silently dropping the rest.
 */
export function mergeOrderRows(rows: OrderRow[]): ImportOrder[] {
  const merged = new Map<string, ImportOrder>();
  for (const r of rows.filter((r) => r.valid)) {
    const key = `${r.orderRef}|${r.productId}`;
    const prev = merged.get(key);
    if (prev) {
      prev.qty += r.qty;
      prev.grossAmount += r.grossAmount;
    } else {
      merged.set(key, { orderRef: r.orderRef, entryDate: r.entryDate, productId: r.productId!, qty: r.qty, grossAmount: r.grossAmount });
    }
  }
  return [...merged.values()];
}
