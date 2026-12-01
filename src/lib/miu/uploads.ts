/**
 * What an uploaded file contains and what importing it would do. Pure: the
 * browser reads the file (uploads-read.ts), this turns it into a preview and
 * the payload for the same Server Action the matching import page uses.
 */
import { finalBalance, type StatementRow } from "../brimo-statement";
import type { ResolvedRow } from "../cash-import";
import { suggestCategory } from "../cash-rules";
import { formatDate, formatIDR } from "../format";
import { mergeOrderRows, resolveOrderRows, type ImportOrder, type Mapping } from "../order-import";
import type { SettlementRow } from "../tiktok-settlement";
import type { ParsedReturn } from "../tiktok-returns";

export type Lookups = {
  channels: { id: string; name: string }[];
  accounts: { id: string; name: string }[];
  categories: { id: string; name: string; kind: "income" | "expense" }[];
  products: { id: string; name: string; sku: string | null }[];
  aliases: { alias: string; productId: string }[];
};

export type UploadData =
  | { kind: "orders"; headers: string[]; records: Record<string, unknown>[]; mapping: Mapping; tiktok: boolean }
  | { kind: "settlement"; rows: SettlementRow[] }
  | { kind: "returns"; rows: ParsedReturn[]; invalid: number }
  | { kind: "brimo"; rows: StatementRow[]; invalid: number }
  | { kind: "cash"; rows: ResolvedRow[] };

export type UploadKind = UploadData["kind"];

export type UploadOptions = { channelId: string; accountId: string; restock: boolean; skipCancelled: boolean };

export type UploadAction =
  | { kind: "orders"; channelId: string; rows: ImportOrder[]; dates: string[] }
  | { kind: "settlement"; channelId: string; rows: { orderRef: string; subtotal: number | null; fee: number }[] }
  | { kind: "returns"; channelId: string; restock: boolean; rows: (Omit<ParsedReturn, "sellerSku"> & { productId: string })[] }
  | {
      kind: "brimo";
      accountId: string;
      statementBalance: number | null;
      rows: (Pick<StatementRow, "key" | "txnDate" | "direction" | "amount" | "description"> & {
        counterparty: string;
        categoryId: string | null;
        needsReview: boolean;
      })[];
    }
  | {
      kind: "cash";
      rows: { txnDate: string; direction: "in" | "out"; accountId: string; categoryId: string; description: string; amount: number }[];
    };

export type Preview = {
  title: string;
  lines: { label: string; value: string }[];
  warnings: string[];
  /** A few rows to eyeball. Shown on screen only, never sent to the AI. */
  sample: string[];
  /** Null until everything needed to import is filled in. */
  action: UploadAction | null;
  /** Totals only, safe to put in the chat history the AI reads. */
  note: string;
};

export const UPLOAD_LABEL: Record<UploadKind, string> = {
  orders: "Impor penjualan",
  settlement: "Fee asli TikTok (laporan penyelesaian)",
  returns: "Impor retur TikTok",
  brimo: "Impor mutasi BRImo",
  cash: "Impor Excel Arus Kas",
};

export const needsChannel = (kind: UploadKind) => kind === "orders" || kind === "settlement" || kind === "returns";

const sum = <T>(rows: T[], get: (r: T) => number) => rows.reduce((s, r) => s + get(r), 0);

function range(dates: string[]) {
  if (dates.length === 0) return "-";
  const sorted = [...dates].sort();
  const [first, last] = [sorted[0], sorted[sorted.length - 1]];
  return first === last ? formatDate(first) : `${formatDate(first)} – ${formatDate(last)}`;
}

function inOut(rows: { direction: "in" | "out" | null; amount: number }[]) {
  const total = (d: "in" | "out") => sum(rows.filter((r) => r.direction === d), (r) => r.amount);
  return [
    { label: "Uang masuk", value: formatIDR(total("in")) },
    { label: "Uang keluar", value: formatIDR(total("out")) },
  ];
}

export function previewUpload(data: UploadData, options: UploadOptions, lookups: Lookups, today: string): Preview {
  const title = UPLOAD_LABEL[data.kind];
  const warnings: string[] = [];
  let lines: Preview["lines"] = [];
  let sample: string[] = [];
  let action: UploadAction | null = null;
  const channelId = options.channelId;
  if (needsChannel(data.kind) && !channelId) warnings.push("Pilih channel dulu.");

  if (data.kind === "orders") {
    const sku = new Map(lookups.products.filter((p) => p.sku).map((p) => [p.sku!.toLowerCase().trim(), p.id]));
    const resolved = resolveOrderRows(data.records, data.mapping, sku, data.headers, options.skipCancelled);
    const rows = mergeOrderRows(resolved);
    const cancelled = resolved.filter((r) => r.cancelled).length;
    const skipped = resolved.filter((r) => !r.valid && !r.cancelled);
    const unknownSku = [...new Set(skipped.filter((r) => !r.productId).map((r) => r.skuValue || "(kosong)"))];
    const dates = [...new Set(rows.map((r) => r.entryDate))].sort();
    lines = [
      { label: "Baris siap diimpor", value: `${rows.length} (${new Set(rows.map((r) => r.orderRef)).size} pesanan)` },
      { label: "Jumlah barang", value: `${sum(rows, (r) => r.qty)} pcs` },
      { label: "Total bruto", value: formatIDR(sum(rows, (r) => r.grossAmount)) },
      { label: "Tanggal", value: range(dates) },
      ...(cancelled ? [{ label: "Pesanan batal dilewati", value: String(cancelled) }] : []),
      ...(skipped.length ? [{ label: "Baris dilewati", value: String(skipped.length) }] : []),
    ];
    if (!data.tiktok) warnings.push("Bukan format TikTok yang dikenal; kolom ditebak. Cek angkanya dengan teliti.");
    if (unknownSku.length) {
      warnings.push(
        `SKU tidak cocok dengan produk: ${unknownSku.slice(0, 5).join(", ")}${unknownSku.length > 5 ? ` dan ${unknownSku.length - 5} lainnya` : ""}.`
      );
    }
    sample = rows.slice(0, 5).map((r) => `${formatDate(r.entryDate)} · ${r.orderRef} · ${r.qty} pcs · ${formatIDR(r.grossAmount)}`);
    if (channelId && rows.length) action = { kind: "orders", channelId, rows, dates };
  }

  if (data.kind === "settlement") {
    const rows = data.rows.map((r) => ({ orderRef: r.orderRef, subtotal: r.subtotal, fee: r.fee }));
    lines = [
      { label: "Pesanan di file", value: String(rows.length) },
      { label: "Total fee", value: formatIDR(sum(rows, (r) => r.fee)) },
      { label: "Tanggal cair", value: range(data.rows.flatMap((r) => (r.paidDate ? [r.paidDate] : []))) },
    ];
    warnings.push("Fee estimasi pada pesanan yang cocok akan diganti fee asli. Pesanan yang belum ada di Penjualan dilewati.");
    sample = data.rows.slice(0, 5).map((r) => `${r.orderRef} · fee ${formatIDR(r.fee)}`);
    if (channelId && rows.length) action = { kind: "settlement", channelId, rows };
  }

  if (data.kind === "returns") {
    const bySku = new Map(lookups.products.filter((p) => p.sku).map((p) => [p.sku!.toLowerCase(), p.id]));
    const byName = new Map(lookups.products.map((p) => [p.name.toLowerCase(), p.id]));
    for (const a of lookups.aliases) byName.set(a.alias.toLowerCase(), a.productId);
    const rows = data.rows.flatMap(({ sellerSku, ...r }) => {
      const productId =
        (sellerSku ? bySku.get(sellerSku.toLowerCase()) : undefined) ??
        (r.productName ? byName.get(r.productName.toLowerCase()) : undefined);
      return productId ? [{ ...r, productId }] : [];
    });
    const unmatched = data.rows.length - rows.length;
    lines = [
      { label: "Retur siap diimpor", value: String(rows.length) },
      { label: "Jumlah barang", value: `${sum(rows, (r) => r.qty)} pcs` },
      { label: "Total refund", value: formatIDR(sum(rows, (r) => r.refundAmount)) },
      { label: "Tanggal diajukan", value: range(rows.map((r) => r.requestedAt.slice(0, 10))) },
    ];
    if (unmatched) warnings.push(`${unmatched} retur produknya tidak dikenali dan dilewati. Pakai halaman impor retur untuk memilih produknya.`);
    if (data.invalid) warnings.push(`${data.invalid} baris tidak terbaca.`);
    sample = rows.slice(0, 5).map((r) => `${r.externalOrderId} · ${r.qty} pcs · ${formatIDR(r.refundAmount)}`);
    if (channelId && rows.length) action = { kind: "returns", channelId, restock: options.restock, rows };
  }

  if (data.kind === "brimo") {
    const categoryByName = new Map(lookups.categories.map((c) => [c.name, c.id]));
    const rows = data.rows.map((row) => {
      const rule = suggestCategory(
        { direction: row.direction, counterparty: row.description, note: row.note, description: row.description },
        today
      );
      return {
        key: row.key,
        txnDate: row.txnDate,
        direction: row.direction,
        amount: row.amount,
        description: row.description,
        counterparty: row.description.slice(0, 120),
        categoryId: rule.categoryName ? (categoryByName.get(rule.categoryName) ?? null) : null,
        needsReview: rule.needsReview,
      };
    });
    const balance = finalBalance(data.rows);
    const review = rows.filter((r) => r.needsReview).length;
    lines = [
      { label: "Mutasi di file", value: String(rows.length) },
      ...inOut(rows),
      { label: "Tanggal", value: range(rows.map((r) => r.txnDate)) },
      ...(balance !== null ? [{ label: "Saldo akhir di file", value: formatIDR(balance) }] : []),
      ...(review ? [{ label: "Ditandai 'Perlu dicek'", value: String(review) }] : []),
    ];
    warnings.push("Mutasi yang sudah pernah diimpor tidak akan dobel.");
    if (data.invalid) warnings.push(`${data.invalid} baris tidak terbaca.`);
    if (!options.accountId) warnings.push("Pilih akun dulu.");
    sample = data.rows.slice(0, 5).map((r) => `${formatDate(r.txnDate)} · ${r.direction === "in" ? "+" : "-"}${formatIDR(r.amount)} · ${r.description}`);
    if (options.accountId && rows.length) action = { kind: "brimo", accountId: options.accountId, statementBalance: balance, rows };
  }

  if (data.kind === "cash") {
    const valid = data.rows.filter((r) => r.valid);
    const bad = data.rows.filter((r) => !r.valid);
    lines = [
      { label: "Baris siap diimpor", value: String(valid.length) },
      ...inOut(valid),
      { label: "Tanggal", value: range(valid.map((r) => r.txnDate)) },
    ];
    if (bad.length) warnings.push(`${bad.length} baris tidak valid dan dilewati (contoh: ${bad[0].reason}).`);
    warnings.push("Impor ini tidak memeriksa catatan ganda. Jangan unggah file yang sama dua kali.");
    sample = valid.slice(0, 5).map((r) => `${formatDate(r.txnDate)} · ${r.direction === "in" ? "+" : "-"}${formatIDR(r.amount)} · ${r.description}`);
    if (valid.length) {
      action = {
        kind: "cash",
        rows: valid.map((r) => ({
          txnDate: r.txnDate,
          direction: r.direction!,
          accountId: r.accountId!,
          categoryId: r.categoryId ?? "",
          description: r.description,
          amount: r.amount,
        })),
      };
    }
  }

  if (!action && warnings.length === 0) warnings.push("Tidak ada baris yang bisa diimpor.");
  const note = `[File terbaca: ${title}. ${lines.map((l) => `${l.label}: ${l.value}`).join("; ")}]`;
  return { title, lines, warnings, sample, action, note };
}
