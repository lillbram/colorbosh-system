/**
 * Turns what the model asked for into a proposal: a payload the server can run
 * and a card the owner reads before confirming. Pure functions — all data comes
 * in as arguments, nothing is written.
 */
import { z } from "zod";
import { formatDate, formatIDR } from "../format";
import { findOne } from "./match";

export type Catalog = {
  today: string;
  products: { id: string; name: string; sku: string | null; price: number; stock: number; hasOpening: boolean }[];
  channels: { id: string; name: string; feePct: number }[];
  accounts: { id: string; name: string }[];
  categories: { id: string; name: string; kind: "income" | "expense" }[];
};

export type CashRow = {
  id: string;
  date: string;
  accountId: string | null;
  direction: "in" | "out";
  amount: number;
  categoryId: string | null;
  description: string;
  relatedType: string | null;
  status: "draft" | "confirmed";
};

export type CashFields = {
  date: string;
  accountId: string;
  direction: "in" | "out";
  amount: number;
  categoryId: string | null;
  description: string;
};

export type Payload =
  | {
      kind: "sale";
      date: string;
      channelId: string;
      discount: number;
      note: string;
      items: { productId: string; productName: string; qty: number; unitPrice: number }[];
    }
  | { kind: "stock_in"; date: string; productId: string; productName: string; qty: number; note: string }
  | { kind: "stock_opening"; date: string; productId: string; productName: string; qty: number }
  | { kind: "stock_count"; date: string; counts: { productId: string; productName: string; expected: number; physical: number }[] }
  | ({ kind: "cash_new" } & CashFields)
  | { kind: "cash_edit"; id: string; before: CashFields; after: CashFields }
  | { kind: "cash_confirm"; id: string; date: string; amount: number }
  | {
      kind: "sale_cancel";
      /** Set when a whole cashier order is cancelled at once. */
      orderRef: string | null;
      date: string;
      amount: number;
      rows: { id: string; productId: string | null; productName: string; qty: number }[];
    };

export type Card = {
  title: string;
  lines: { label: string; value: string }[];
  warnings: string[];
  /** Destructive cards: the owner must retype this amount before confirming. */
  retypeAmount?: number;
};

export type Plan = { payload: Payload; card: Card; error?: undefined } | { error: string };

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Tanggal harus YYYY-MM-DD").optional();
const money = z.number().int("Nominal harus bilangan bulat rupiah").positive("Nominal harus lebih dari 0").max(999_999_999);
const count = z.number().int("Jumlah harus bilangan bulat").min(0).max(100_000);
const text = z.string().trim().max(200);

export const saleInput = z.object({
  channel: text,
  items: z.array(z.object({ product: text, qty: count.min(1), unitPrice: money.optional() })).min(1).max(20),
  date,
  discount: z.number().int().min(0).optional(),
  note: text.optional(),
});

export const stockInput = z.object({
  action: z.enum(["masuk", "kurangi", "hitung_fisik", "stok_awal"]),
  items: z.array(z.object({ product: text, qty: count })).min(1).max(20),
  date,
  note: text.optional(),
});

export const cashInput = z.object({
  direction: z.enum(["in", "out"]),
  amount: money,
  description: text.min(1, "Keterangan wajib diisi"),
  account: text.optional(),
  category: text.optional(),
  date,
});

export const cashEditInput = z.object({
  transactionId: z.string().uuid(),
  direction: z.enum(["in", "out"]).optional(),
  amount: money.optional(),
  description: text.min(1).optional(),
  account: text.optional(),
  category: text.optional(),
  date,
});

export const cashConfirmInput = z.object({ transactionId: z.string().uuid() });

const arrow = (direction: "in" | "out") => (direction === "out" ? "Uang Keluar" : "Uang Masuk");

function checkDate(value: string | undefined, today: string): { date: string; error?: undefined } | { error: string } {
  const d = value ?? today;
  if (Number.isNaN(Date.parse(d)) || new Date(d).toISOString().slice(0, 10) !== d) return { error: `Tanggal ${d} tidak valid.` };
  if (d > today) return { error: "Tanggal tidak boleh di masa depan." };
  return { date: d };
}

export function planSale(raw: unknown, catalog: Catalog): Plan {
  const input = saleInput.parse(raw);
  const when = checkDate(input.date, catalog.today);
  if (when.error !== undefined) return { error: when.error };
  const channel = findOne(catalog.channels, input.channel, "channel");
  if (!channel.item) return { error: channel.error };

  const items: Extract<Payload, { kind: "sale" }>["items"] = [];
  const warnings: string[] = [];
  for (const line of input.items) {
    const found = findOne(catalog.products, line.product, "produk", (p) => p.sku);
    if (!found.item) return { error: found.error };
    const p = found.item;
    const unitPrice = line.unitPrice ?? Math.round(p.price);
    if (!(unitPrice > 0)) return { error: `${p.name} belum punya harga katalog. Tanyakan harga satuannya.` };
    const same = items.find((i) => i.productId === p.id);
    if (same) {
      if (same.unitPrice !== unitPrice) return { error: `${p.name} muncul dua kali dengan harga berbeda. Catat terpisah.` };
      same.qty += line.qty;
    } else items.push({ productId: p.id, productName: p.name.trim(), qty: line.qty, unitPrice });
    if (line.unitPrice && p.price > 0 && line.unitPrice !== Math.round(p.price)) {
      warnings.push(`Harga ${p.name.trim()} beda dari katalog (${formatIDR(p.price)}).`);
    }
  }

  const discount = input.discount ?? 0;
  const gross = items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
  if (items.length > 1 && when.date !== catalog.today) {
    return { error: "Untuk tanggal selain hari ini, catat satu produk per penjualan." };
  }
  if (items.length > 1 && discount > 0) return { error: "Diskon hanya bisa untuk penjualan satu produk. Catat terpisah." };
  if (discount >= gross) return { error: "Diskon harus lebih kecil dari total penjualan." };

  for (const i of items) {
    const p = catalog.products.find((x) => x.id === i.productId)!;
    if (!p.hasOpening) warnings.push(`Stok awal ${i.productName} belum diatur, jadi angka stoknya belum akurat.`);
    if (i.qty > Math.max(0, p.stock)) {
      warnings.push(`Stok ${i.productName} tercatat ${Math.max(0, p.stock)} pcs; stok hanya berkurang sebanyak itu.`);
    }
  }

  const fee = Math.round((gross * channel.item.feePct) / 100);
  const lines = [
    ...items.map((i) => ({ label: i.productName, value: `${i.qty} × ${formatIDR(i.unitPrice)} = ${formatIDR(i.qty * i.unitPrice)}` })),
    { label: "Channel", value: channel.item.name },
    { label: "Tanggal", value: formatDate(when.date) },
    ...(discount ? [{ label: "Diskon", value: formatIDR(discount) }] : []),
    ...(fee ? [{ label: "Perkiraan fee platform", value: formatIDR(fee) }] : []),
    { label: "Total", value: formatIDR(gross - discount) },
    ...(input.note ? [{ label: "Catatan", value: input.note }] : []),
  ];
  return {
    payload: { kind: "sale", date: when.date, channelId: channel.item.id, discount, note: input.note ?? "", items },
    card: { title: "Catat penjualan", lines, warnings },
  };
}

export function planStock(raw: unknown, catalog: Catalog): Plan {
  const input = stockInput.parse(raw);
  const when = checkDate(input.date, catalog.today);
  if (when.error !== undefined) return { error: when.error };

  const rows: { product: Catalog["products"][number]; qty: number }[] = [];
  for (const line of input.items) {
    const found = findOne(catalog.products, line.product, "produk", (p) => p.sku);
    if (!found.item) return { error: found.error };
    if (rows.some((r) => r.product.id === found.item.id)) return { error: `${found.item.name} disebut dua kali.` };
    rows.push({ product: found.item, qty: line.qty });
  }
  const dateLine = { label: "Tanggal", value: formatDate(when.date) };

  if (input.action === "masuk" || input.action === "stok_awal") {
    if (rows.length > 1) return { error: "Untuk stok masuk dan stok awal, buat satu usulan per produk." };
    const { product, qty } = rows[0];
    const name = product.name.trim();
    if (input.action === "masuk") {
      if (qty < 1) return { error: "Jumlah stok masuk minimal 1." };
      return {
        payload: { kind: "stock_in", date: when.date, productId: product.id, productName: name, qty, note: input.note ?? "" },
        card: {
          title: "Stok masuk",
          lines: [
            { label: name, value: `${Math.max(0, product.stock)} → ${Math.max(0, product.stock) + qty} pcs (+${qty})` },
            dateLine,
            ...(input.note ? [{ label: "Catatan", value: input.note }] : []),
          ],
          warnings: product.hasOpening ? [] : [`Stok awal ${name} belum diatur.`],
        },
      };
    }
    if (product.hasOpening) return { error: `Stok awal ${name} sudah diatur. Pakai hitung_fisik untuk koreksi.` };
    return {
      payload: { kind: "stock_opening", date: when.date, productId: product.id, productName: name, qty },
      card: { title: "Atur stok awal", lines: [{ label: name, value: `${qty} pcs` }, dateLine], warnings: ["Stok awal hanya bisa diatur sekali per produk."] },
    };
  }

  const counts: Extract<Payload, { kind: "stock_count" }>["counts"] = [];
  const warnings: string[] = [];
  for (const { product, qty } of rows) {
    const name = product.name.trim();
    const have = Math.max(0, product.stock);
    if (input.action === "kurangi" && (qty < 1 || qty > have)) {
      return { error: `Stok ${name} tercatat ${have} pcs, tidak bisa dikurangi ${qty}.` };
    }
    const physical = input.action === "kurangi" ? have - qty : qty;
    if (physical === product.stock) return { error: `Stok ${name} sudah ${physical} pcs, tidak ada yang diubah.` };
    if (!product.hasOpening) warnings.push(`Stok awal ${name} belum diatur.`);
    counts.push({ productId: product.id, productName: name, expected: product.stock, physical });
  }
  return {
    payload: { kind: "stock_count", date: when.date, counts },
    card: {
      title: "Koreksi stok (opname)",
      lines: [
        ...counts.map((c) => {
          const diff = c.physical - c.expected;
          return { label: c.productName, value: `${c.expected} → ${c.physical} pcs (${diff > 0 ? "+" : ""}${diff})` };
        }),
        dateLine,
      ],
      warnings,
    },
  };
}

function pickCategory(catalog: Catalog, name: string | undefined) {
  if (!name) return { category: null as Catalog["categories"][number] | null };
  const found = findOne(catalog.categories, name, "kategori");
  return found.item ? { category: found.item } : { error: found.error };
}

function kindWarning(direction: "in" | "out", category: Catalog["categories"][number] | null | undefined) {
  if (!category || category.kind === (direction === "in" ? "income" : "expense")) return [];
  return [`Kategori "${category.name}" biasanya untuk ${category.kind === "income" ? "uang masuk" : "uang keluar"}.`];
}

export function planCash(raw: unknown, catalog: Catalog): Plan {
  const input = cashInput.parse(raw);
  const when = checkDate(input.date, catalog.today);
  if (when.error !== undefined) return { error: when.error };

  let account = catalog.accounts.length === 1 && !input.account ? catalog.accounts[0] : undefined;
  if (!account) {
    if (!input.account) return { error: `Tanyakan akun yang dipakai: ${catalog.accounts.map((a) => a.name).join(", ")}` };
    const found = findOne(catalog.accounts, input.account, "akun");
    if (!found.item) return { error: found.error };
    account = found.item;
  }
  const picked = pickCategory(catalog, input.category);
  if (picked.error !== undefined) return { error: picked.error };
  const category = picked.category;

  return {
    payload: {
      kind: "cash_new",
      date: when.date,
      accountId: account.id,
      direction: input.direction,
      amount: input.amount,
      categoryId: category?.id ?? null,
      description: input.description,
    },
    card: {
      title: `Catat ${arrow(input.direction)}`,
      lines: [
        { label: "Nominal", value: formatIDR(input.amount) },
        { label: "Keterangan", value: input.description },
        { label: "Kategori", value: category?.name ?? "(tanpa kategori)" },
        { label: "Akun", value: account.name },
        { label: "Tanggal", value: formatDate(when.date) },
      ],
      warnings: [...kindWarning(input.direction, category), ...(category ? [] : ["Belum ada kategori."])],
    },
  };
}

export function planCashEdit(raw: unknown, catalog: Catalog, row: CashRow | undefined): Plan {
  const input = cashEditInput.parse(raw);
  if (!row) return { error: "Transaksi tidak ditemukan. Cari dulu dengan find_cash_transactions." };
  if (row.relatedType !== "manual" || !row.accountId) return { error: "Transaksi ini tidak bisa diedit lewat Miu. Buka menu Arus Kas." };
  const when = checkDate(input.date ?? row.date, catalog.today);
  if (when.error !== undefined) return { error: when.error };

  let accountId = row.accountId;
  if (input.account) {
    const found = findOne(catalog.accounts, input.account, "akun");
    if (!found.item) return { error: found.error };
    accountId = found.item.id;
  }
  const picked = pickCategory(catalog, input.category);
  if (picked.error !== undefined) return { error: picked.error };

  const before: CashFields = {
    date: row.date,
    accountId: row.accountId,
    direction: row.direction,
    amount: row.amount,
    categoryId: row.categoryId,
    description: row.description,
  };
  const after: CashFields = {
    date: when.date,
    accountId,
    direction: input.direction ?? row.direction,
    amount: input.amount ?? row.amount,
    categoryId: picked.category?.id ?? row.categoryId,
    description: input.description ?? row.description,
  };

  const accountName = (id: string) => catalog.accounts.find((a) => a.id === id)?.name ?? "(akun nonaktif)";
  const categoryName = (id: string | null) => catalog.categories.find((c) => c.id === id)?.name ?? "(tanpa kategori)";
  const show: [string, (f: CashFields) => string][] = [
    ["Nominal", (f) => formatIDR(f.amount)],
    ["Arah", (f) => arrow(f.direction)],
    ["Keterangan", (f) => f.description || "-"],
    ["Kategori", (f) => categoryName(f.categoryId)],
    ["Akun", (f) => accountName(f.accountId)],
    ["Tanggal", (f) => formatDate(f.date)],
  ];
  const changed = show.filter(([, get]) => get(before) !== get(after));
  if (changed.length === 0) return { error: "Tidak ada yang berubah pada transaksi itu." };

  return {
    payload: { kind: "cash_edit", id: row.id, before, after },
    card: {
      title: "Ubah transaksi kas",
      lines: [
        { label: "Transaksi", value: `${formatDate(row.date)} · ${formatIDR(row.amount)} · ${row.description || "-"}` },
        ...changed.map(([label, get]) => ({ label, value: `${get(before)} → ${get(after)}` })),
      ],
      warnings: kindWarning(after.direction, catalog.categories.find((c) => c.id === after.categoryId)),
    },
  };
}

export function planCashConfirm(raw: unknown, catalog: Catalog, row: CashRow | undefined): Plan {
  cashConfirmInput.parse(raw);
  if (!row) return { error: "Transaksi tidak ditemukan. Cari dulu dengan find_cash_transactions." };
  if (row.status !== "draft") return { error: "Transaksi itu sudah dikonfirmasi." };
  return {
    payload: { kind: "cash_confirm", id: row.id, date: row.date, amount: row.amount },
    card: {
      title: "Tandai sudah dicek",
      lines: [
        { label: "Nominal", value: `${arrow(row.direction)} ${formatIDR(row.amount)}` },
        { label: "Keterangan", value: row.description || "-" },
        { label: "Kategori", value: catalog.categories.find((c) => c.id === row.categoryId)?.name ?? "(tanpa kategori)" },
        { label: "Tanggal", value: formatDate(row.date) },
      ],
      warnings: [],
    },
  };
}

export type SaleLine = {
  id: string;
  date: string;
  productId: string | null;
  productName: string;
  channelName: string;
  qty: number;
  gross: number;
  discount: number;
  source: string;
  orderRef: string | null;
  isDeleted: boolean;
  isReturned: boolean;
  hasReturn: boolean;
  /** Pieces that go back to stock: what the sale actually took out. */
  restock: number;
};

export const cancelSaleInput = z.object({ saleId: z.string().uuid(), wholeOrder: z.boolean().optional() });

/** `lines` is the chosen sale plus the other rows of its order, if any. */
export function planCancelSale(raw: unknown, lines: SaleLine[]): Plan {
  const input = cancelSaleInput.parse(raw);
  const target = lines.find((l) => l.id === input.saleId);
  if (!target) return { error: "Penjualan tidak ditemukan. Cari dulu dengan find_sales." };
  if (target.isDeleted) return { error: "Penjualan itu sudah dibatalkan." };
  const siblings = lines.filter((l) => !l.isDeleted && target.orderRef && l.orderRef === target.orderRef);
  if (input.wholeOrder && (target.source !== "pos" || !target.orderRef)) {
    return { error: "Hanya order Kasir yang bisa dibatalkan sekaligus. Batalkan per barang." };
  }
  const rows = input.wholeOrder ? siblings : [target];
  if (rows.some((r) => r.isReturned || r.hasReturn)) {
    return { error: "Penjualan ini punya retur, jadi tidak bisa dibatalkan." };
  }

  const amount = Math.round(rows.reduce((s, r) => s + r.gross - r.discount, 0));
  const restocked = rows.filter((r) => r.restock > 0);
  const others = siblings.length - rows.length;
  return {
    payload: {
      kind: "sale_cancel",
      orderRef: input.wholeOrder ? target.orderRef : null,
      date: target.date,
      amount,
      rows: rows.map((r) => ({ id: r.id, productId: r.productId, productName: r.productName, qty: r.qty })),
    },
    card: {
      title: input.wholeOrder ? "Batalkan order Kasir" : "Batalkan penjualan",
      lines: [
        ...rows.map((r) => ({ label: r.productName, value: `${r.qty} pcs · ${formatIDR(r.gross - r.discount)}` })),
        { label: "Channel", value: target.channelName },
        { label: "Tanggal", value: formatDate(target.date) },
        { label: "Total yang dibatalkan", value: formatIDR(amount) },
        {
          label: "Stok kembali",
          value: restocked.length ? restocked.map((r) => `${r.productName} +${r.restock}`).join(", ") : "tidak ada",
        },
      ],
      warnings: [
        "Pembatalan tidak bisa diurungkan.",
        ...(others > 0 ? [`Order ini punya ${others} barang lain yang tetap tercatat.`] : []),
      ],
      retypeAmount: amount,
    },
  };
}

/** "28.693" or "Rp 28.693" match 28693. Anything else, including decimals, does not. */
export function amountMatches(typed: string, expected: number): boolean {
  const text = typed.trim().replace(/^rp\.?\s*/i, "");
  return /^(\d+|\d{1,3}(\.\d{3})+)$/.test(text) && Number(text.replace(/\./g, "")) === expected;
}
