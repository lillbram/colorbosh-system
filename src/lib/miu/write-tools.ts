/**
 * Tools that prepare records. They only read the database and return a plan;
 * saving happens later in execute.ts, after the owner presses Konfirmasi.
 */
import { and, desc, eq, gte, ilike, inArray, lte, ne, or, sql } from "drizzle-orm";
import type OpenAI from "openai";
import { z } from "zod";
import { db } from "@/db";
import {
  accounts,
  cashTransactions,
  categories,
  channels,
  monthClosings,
  products,
  salesEntries,
  salesReturns,
  stockMovements,
} from "@/db/schema";
import { redactNumbers } from "@/lib/miu/compare";
import {
  cashConfirmInput,
  cancelSaleInput,
  cashEditInput,
  planCancelSale,
  planCash,
  planCashConfirm,
  planCashEdit,
  planSale,
  planStock,
  type CashRow,
  type Catalog,
  type Plan,
  type SaleLine,
} from "@/lib/miu/plan";
import { formatIDR } from "@/lib/format";
import { monthLabel, todayJakarta } from "@/lib/period";

type Schema = Record<string, unknown>;

function tool(name: string, description: string, properties: Schema, required: string[] = []): OpenAI.Chat.Completions.ChatCompletionTool {
  return {
    type: "function",
    function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
  };
}

const str = (description: string) => ({ type: "string", description });
const int = (description: string) => ({ type: "integer", description });
const dateProp = str("YYYY-MM-DD; kosongkan untuk hari ini");
const direction = { type: "string", enum: ["in", "out"], description: "in = uang masuk, out = uang keluar" };
const PROPOSAL = " TIDAK menyimpan apa pun: pemilik harus menekan Konfirmasi.";

export const WRITE_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  tool("get_catalog", "Daftar produk (harga, stok), channel, akun kas, dan kategori yang ada.", {}),
  tool(
    "find_cash_transactions",
    "Cari transaksi Arus Kas beserta id-nya, untuk diubah atau dikonfirmasi.",
    {
      start: str("YYYY-MM-DD, opsional"),
      end: str("YYYY-MM-DD, opsional"),
      keyword: str("Kata di keterangan, opsional"),
      onlyDraft: { type: "boolean", description: "Hanya yang masih 'Perlu dicek'" },
    }
  ),
  tool(
    "propose_sale",
    `Siapkan pencatatan penjualan.${PROPOSAL}`,
    {
      channel: str("Nama channel"),
      items: {
        type: "array",
        items: {
          type: "object",
          properties: { product: str("Nama atau SKU"), qty: int("Jumlah pcs"), unitPrice: int("Harga satuan rupiah; kosongkan untuk harga katalog") },
          required: ["product", "qty"],
          additionalProperties: false,
        },
      },
      date: dateProp,
      discount: int("Diskon total dalam rupiah, opsional"),
      note: str("Catatan pembeli, opsional"),
    },
    ["channel", "items"]
  ),
  tool(
    "propose_stock",
    `Siapkan perubahan stok. masuk = barang datang (tambah); kurangi = barang berkurang selain karena penjualan; hitung_fisik = jumlah fisik sekarang; stok_awal = pertama kali diisi.${PROPOSAL}`,
    {
      action: { type: "string", enum: ["masuk", "kurangi", "hitung_fisik", "stok_awal"] },
      items: {
        type: "array",
        items: {
          type: "object",
          properties: { product: str("Nama atau SKU"), qty: int("Untuk hitung_fisik/stok_awal: jumlah total; lainnya: jumlah perubahan") },
          required: ["product", "qty"],
          additionalProperties: false,
        },
      },
      date: dateProp,
      note: str("Catatan, opsional"),
    },
    ["action", "items"]
  ),
  tool(
    "propose_cash",
    `Siapkan satu transaksi kas baru.${PROPOSAL}`,
    { direction, amount: int("Rupiah, angka saja"), description: str("Keterangan"), account: str("Nama akun"), category: str("Nama kategori"), date: dateProp },
    ["direction", "amount", "description"]
  ),
  tool(
    "propose_cash_edit",
    `Siapkan perubahan satu transaksi kas manual. Isi hanya yang berubah.${PROPOSAL}`,
    {
      transactionId: str("id dari find_cash_transactions"),
      direction,
      amount: int("Rupiah"),
      description: str("Keterangan baru"),
      account: str("Nama akun"),
      category: str("Nama kategori"),
      date: str("YYYY-MM-DD"),
    },
    ["transactionId"]
  ),
  tool(
    "propose_cash_confirm",
    `Siapkan konfirmasi satu transaksi kas berstatus 'Perlu dicek'.${PROPOSAL}`,
    { transactionId: str("id dari find_cash_transactions") },
    ["transactionId"]
  ),
  tool(
    "find_sales",
    "Cari penjualan yang masih aktif beserta id-nya, terbaru dulu. Pakai sebelum membatalkan.",
    {
      start: str("YYYY-MM-DD, opsional"),
      end: str("YYYY-MM-DD, opsional"),
      product: str("Bagian nama produk, opsional"),
      channel: str("Bagian nama channel, opsional"),
    }
  ),
  tool(
    "propose_cancel_sale",
    "Siapkan pembatalan penjualan (salah input atau pesanan batal). TIDAK membatalkan apa pun: pemilik harus mengetik ulang nominal di kartu.",
    {
      saleId: str("id dari find_sales"),
      wholeOrder: { type: "boolean", description: "true = seluruh order Kasir (POS) itu" },
    },
    ["saleId"]
  ),
];

const likeText = (value: string) => `%${value.replace(/[\\%_]/g, "\\$&")}%`;

const saleColumns = {
  id: salesEntries.id,
  date: salesEntries.entryDate,
  productId: salesEntries.productId,
  productName: products.name,
  channelName: channels.name,
  channelId: salesEntries.channelId,
  qty: salesEntries.qty,
  gross: salesEntries.grossAmount,
  discount: salesEntries.discount,
  source: salesEntries.source,
  orderRef: salesEntries.orderRef,
  isDeleted: salesEntries.isDeleted,
  isReturned: salesEntries.isReturned,
};

const findSalesInput = z.object({
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  product: z.string().max(100).optional(),
  channel: z.string().max(100).optional(),
});

async function findSales(raw: unknown) {
  const f = findSalesInput.parse(raw);
  const rows = await db
    .select(saleColumns)
    .from(salesEntries)
    .leftJoin(products, eq(products.id, salesEntries.productId))
    .leftJoin(channels, eq(channels.id, salesEntries.channelId))
    .where(
      and(
        eq(salesEntries.isDeleted, false),
        eq(salesEntries.isReturned, false),
        f.start ? gte(salesEntries.entryDate, f.start) : undefined,
        f.end ? lte(salesEntries.entryDate, f.end) : undefined,
        f.product ? ilike(products.name, likeText(f.product)) : undefined,
        f.channel ? ilike(channels.name, likeText(f.channel)) : undefined
      )
    )
    .orderBy(desc(salesEntries.entryDate), desc(salesEntries.createdAt))
    .limit(20);
  // Order numbers stay on the server; the model only needs to know which rows belong together.
  const groups = new Map<string, number>();
  return {
    maksimal: 20,
    penjualan: rows.map((r) => {
      const key = r.source === "pos" && r.orderRef ? r.orderRef : null;
      if (key && !groups.has(key)) groups.set(key, groups.size + 1);
      return {
        id: r.id,
        tanggal: r.date,
        produk: r.productName?.trim() ?? "(tanpa produk)",
        channel: r.channelName,
        qty: r.qty,
        total: Number(r.gross) - Number(r.discount ?? 0),
        sumber: r.source,
        orderKasir: key ? groups.get(key) : null,
      };
    }),
  };
}

/** The chosen sale plus the other rows of its cashier order, with what a cancel would restock. */
export async function loadSaleLines(id: string): Promise<SaleLine[]> {
  const base = () =>
    db
      .select(saleColumns)
      .from(salesEntries)
      .leftJoin(products, eq(products.id, salesEntries.productId))
      .leftJoin(channels, eq(channels.id, salesEntries.channelId));
  const [target] = await base().where(eq(salesEntries.id, id));
  if (!target) return [];
  const rows =
    target.source === "pos" && target.orderRef ? await base().where(eq(salesEntries.orderRef, target.orderRef)) : [target];

  const ids = rows.map((r) => r.id);
  const [taken, returns] = await Promise.all([
    db
      .select({ refId: stockMovements.refId, qty: stockMovements.qty })
      .from(stockMovements)
      .where(and(eq(stockMovements.refType, "sales_entry"), eq(stockMovements.type, "sale_out"), inArray(stockMovements.refId, ids))),
    db
      .select({ entryId: salesReturns.salesEntryId, orderId: salesReturns.externalOrderId, productId: salesReturns.productId })
      .from(salesReturns)
      .where(
        and(
          eq(salesReturns.isDeleted, false),
          ne(salesReturns.status, "rejected"),
          or(
            inArray(salesReturns.salesEntryId, ids),
            target.orderRef ? eq(salesReturns.externalOrderId, target.orderRef) : undefined
          )
        )
      ),
  ]);
  const restock = new Map(taken.map((t) => [t.refId, -t.qty]));
  return rows.map((r) => ({
    id: r.id,
    date: r.date,
    productId: r.productId,
    productName: r.productName?.trim() ?? "(tanpa produk)",
    channelName: r.channelName ?? "-",
    qty: r.qty,
    gross: Number(r.gross),
    discount: Number(r.discount ?? 0),
    source: r.source ?? "manual",
    orderRef: r.orderRef,
    isDeleted: !!r.isDeleted,
    isReturned: !!r.isReturned,
    hasReturn: returns.some((x) => x.entryId === r.id || (x.orderId === r.orderRef && x.productId === r.productId)),
    restock: restock.get(r.id) ?? 0,
  }));
}

async function loadCatalog(): Promise<Catalog> {
  const [productRows, stockRows, channelRows, accountRows, categoryRows] = await Promise.all([
    db
      .select({ id: products.id, name: products.name, sku: products.sku, price: products.basePrice })
      .from(products)
      .where(and(eq(products.isDeleted, false), eq(products.isActive, true))),
    db
      .select({
        productId: stockMovements.productId,
        qty: sql<number>`coalesce(sum(${stockMovements.qty}), 0)::int`,
        openings: sql<number>`count(*) filter (where ${stockMovements.type} = 'opening')::int`,
      })
      .from(stockMovements)
      .groupBy(stockMovements.productId),
    db.select({ id: channels.id, name: channels.name, fee: channels.defaultFeePct }).from(channels),
    db.select({ id: accounts.id, name: accounts.name }).from(accounts).where(eq(accounts.isActive, true)),
    db.select({ id: categories.id, name: categories.name, kind: categories.kind }).from(categories),
  ]);
  const stock = new Map(stockRows.map((r) => [r.productId, r]));
  return {
    today: todayJakarta(),
    products: productRows.map((p) => ({
      id: p.id,
      name: p.name,
      sku: p.sku,
      price: Number(p.price ?? 0),
      stock: stock.get(p.id)?.qty ?? 0,
      hasOpening: (stock.get(p.id)?.openings ?? 0) > 0,
    })),
    channels: channelRows.map((c) => ({ id: c.id, name: c.name, feePct: Number(c.fee ?? 0) })),
    accounts: accountRows,
    categories: categoryRows,
  };
}

const cashColumns = {
  id: cashTransactions.id,
  date: cashTransactions.txnDate,
  accountId: cashTransactions.accountId,
  direction: cashTransactions.direction,
  amount: cashTransactions.amount,
  categoryId: cashTransactions.categoryId,
  description: cashTransactions.description,
  relatedType: cashTransactions.relatedType,
  status: cashTransactions.status,
};

export async function loadCashRow(id: string): Promise<CashRow | undefined> {
  const [r] = await db
    .select(cashColumns)
    .from(cashTransactions)
    .where(and(eq(cashTransactions.id, id), eq(cashTransactions.isDeleted, false)));
  return r ? { ...r, amount: Number(r.amount), description: r.description ?? "" } : undefined;
}

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const findInput = z.object({ start: ymd.optional(), end: ymd.optional(), keyword: z.string().max(100).optional(), onlyDraft: z.boolean().optional() });

async function findCash(raw: unknown) {
  const f = findInput.parse(raw);
  const rows = await db
    .select(cashColumns)
    .from(cashTransactions)
    .where(
      and(
        eq(cashTransactions.isDeleted, false),
        f.start ? gte(cashTransactions.txnDate, f.start) : undefined,
        f.end ? lte(cashTransactions.txnDate, f.end) : undefined,
        f.keyword ? ilike(cashTransactions.description, `%${f.keyword.replace(/[\\%_]/g, "\\$&")}%`) : undefined,
        f.onlyDraft ? eq(cashTransactions.status, "draft") : undefined
      )
    )
    .orderBy(desc(cashTransactions.txnDate), desc(cashTransactions.createdAt))
    .limit(20);
  const names = new Map((await db.select({ id: categories.id, name: categories.name }).from(categories)).map((c) => [c.id, c.name]));
  return {
    maksimal: 20,
    transaksi: rows.map((r) => ({
      id: r.id,
      tanggal: r.date,
      arah: r.direction,
      nominal: Number(r.amount),
      kategori: r.categoryId ? names.get(r.categoryId) : null,
      keterangan: redactNumbers(r.description ?? ""),
      status: r.status,
    })),
  };
}

/** Checks that need the database: likely duplicates and closed months. */
async function addWarnings(plan: Plan): Promise<Plan> {
  if (plan.error !== undefined) return plan;
  const { payload, card } = plan;

  if (payload.kind === "sale") {
    const same = await db
      .select({ productId: salesEntries.productId, qty: salesEntries.qty, source: salesEntries.source })
      .from(salesEntries)
      .where(
        and(
          eq(salesEntries.isDeleted, false),
          eq(salesEntries.entryDate, payload.date),
          eq(salesEntries.channelId, payload.channelId),
          inArray(salesEntries.productId, payload.items.map((i) => i.productId))
        )
      );
    for (const i of payload.items) {
      if (same.some((s) => s.productId === i.productId && s.qty === i.qty)) {
        card.warnings.push(`Sudah ada penjualan ${i.qty} pcs ${i.productName} di tanggal dan channel ini. Pastikan bukan catatan ganda.`);
      }
    }
    if (same.some((s) => s.source === "live_bulk")) {
      card.warnings.push("Tanggal ini sudah punya Rekap Live untuk produk tersebut. Hati-hati terhitung dua kali.");
    }
  }

  if (payload.kind === "cash_new") {
    const [dup] = await db
      .select({ id: cashTransactions.id })
      .from(cashTransactions)
      .where(
        and(
          eq(cashTransactions.isDeleted, false),
          eq(cashTransactions.txnDate, payload.date),
          eq(cashTransactions.direction, payload.direction),
          eq(cashTransactions.amount, String(payload.amount))
        )
      )
      .limit(1);
    if (dup) card.warnings.push(`Sudah ada transaksi ${formatIDR(payload.amount)} di tanggal ini. Pastikan bukan catatan ganda.`);
  }

  const dates =
    payload.kind === "sale" || payload.kind === "cash_new" || payload.kind === "cash_confirm" || payload.kind === "sale_cancel"
      ? [payload.date]
      : payload.kind === "cash_edit"
        ? [payload.before.date, payload.after.date]
        : [];
  if (dates.length > 0) {
    const locked = await db
      .select({ month: monthClosings.month })
      .from(monthClosings)
      .where(inArray(monthClosings.month, [...new Set(dates.map((d) => d.slice(0, 7)))]));
    for (const l of locked) card.warnings.push(`Bulan ${monthLabel(l.month)} sudah ditutup. Perubahan ini akan tercatat di audit.`);
  }
  return plan;
}

export async function runWriteTool(name: string, input: unknown, propose: (plan: Extract<Plan, { payload: unknown }>) => boolean): Promise<unknown> {
  if (name === "find_cash_transactions") return findCash(input);
  if (name === "find_sales") return findSales(input);
  const catalog = await loadCatalog();
  if (name === "get_catalog") {
    return {
      produk: catalog.products.map((p) => ({ nama: p.name.trim(), sku: p.sku, harga: p.price, stok: Math.max(0, p.stock), stokAwalDiatur: p.hasOpening })),
      channel: catalog.channels.map((c) => c.name),
      akun: catalog.accounts.map((a) => a.name),
      kategori: catalog.categories.map((c) => ({ nama: c.name, arah: c.kind === "income" ? "in" : "out" })),
    };
  }

  let plan: Plan;
  try {
    if (name === "propose_sale") plan = planSale(input, catalog);
    else if (name === "propose_stock") plan = planStock(input, catalog);
    else if (name === "propose_cash") plan = planCash(input, catalog);
    else if (name === "propose_cancel_sale") plan = planCancelSale(input, await loadSaleLines(cancelSaleInput.parse(input).saleId));
    else if (name === "propose_cash_edit") plan = planCashEdit(input, catalog, await loadCashRow(cashEditInput.parse(input).transactionId));
    else if (name === "propose_cash_confirm") plan = planCashConfirm(input, catalog, await loadCashRow(cashConfirmInput.parse(input).transactionId));
    else return { error: `Tool tidak dikenal: ${name}` };
  } catch (err) {
    // Tell the model which field was wrong so it can ask the owner.
    if (err instanceof z.ZodError) {
      return { error: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
    }
    throw err;
  }

  plan = await addWarnings(plan);
  if (plan.error !== undefined) return { error: plan.error };
  if (!propose(plan)) return { error: "Terlalu banyak usulan sekaligus. Selesaikan yang ada dulu." };
  return { status: "menunggu_konfirmasi", belumTersimpan: true, kartu: plan.card };
}

export const WRITE_TOOL_NAMES = new Set(WRITE_TOOLS.map((t) => (t.type === "function" ? t.function.name : "")));
