"use client";

import { useEffect, useMemo, useState } from "react";
import { importBankStatement } from "@/app/(dashboard)/cash-flow/bank-import/actions";
import { bulkImportCashTransactions } from "@/app/(dashboard)/cash-flow/actions";
import { getLiveOverlap, importSalesCsv } from "@/app/(dashboard)/sales/actions";
import { importTikTokReturns } from "@/app/(dashboard)/sales/returns/actions";
import { applyTikTokSettlement } from "@/app/(dashboard)/sales/settlements/actions";
import { formatDate, formatIDR } from "@/lib/format";
import { needsChannel, previewUpload, type Lookups, type UploadAction, type UploadData } from "@/lib/miu/uploads";
import { CardActions, CardLines, CardSelect, CardShell, CardWarnings, type CardResult } from "./card-parts";

type Overlap = Awaited<ReturnType<typeof getLiveOverlap>>;

/** Runs the same Server Action as the matching import page. */
async function runImport(action: UploadAction, replaceLiveDates: string[]): Promise<CardResult> {
  const fail = (message: string): CardResult => ({ status: "failed", message });
  const done = (message: string): CardResult => ({ status: "done", message });

  if (action.kind === "orders") {
    const form = new FormData();
    form.set("channelId", action.channelId);
    form.set("rowsJson", JSON.stringify(action.rows));
    if (replaceLiveDates.length) form.set("replaceLiveDates", JSON.stringify(replaceLiveDates));
    const res = await importSalesCsv(form);
    if (res.error !== undefined) return fail(res.error);
    return done(`${res.insertedCount} baris diimpor${res.skipped ? `, ${res.skipped} dilewati (sudah ada)` : ""}.`);
  }
  if (action.kind === "settlement") {
    const res = await applyTikTokSettlement({ channelId: action.channelId, rows: action.rows });
    if (!res.ok) return fail(res.error);
    return done(
      `${res.updated} pesanan diperbarui, fee ${formatIDR(res.totalFee)}.` +
        (res.unmatched.length ? ` ${res.unmatched.length} pesanan belum ada di Penjualan.` : "") +
        (res.mismatched.length ? ` ${res.mismatched.length} pesanan subtotalnya berbeda, cek di halaman impor fee.` : "")
    );
  }
  if (action.kind === "returns") {
    const res = await importTikTokReturns({ channelId: action.channelId, restock: action.restock, rows: action.rows });
    if (res.error !== undefined) return fail(res.error);
    return done(`${res.inserted} retur baru, ${res.updated} diperbarui.`);
  }
  if (action.kind === "brimo") {
    const res = await importBankStatement({ accountId: action.accountId, statementBalance: action.statementBalance, rows: action.rows });
    if (!res.ok) return fail(res.error);
    const balance =
      res.statementBalance === null
        ? ""
        : res.computedBalance === res.statementBalance
          ? " Saldo cocok."
          : ` Saldo di aplikasi ${formatIDR(res.computedBalance)}, di mutasi ${formatIDR(res.statementBalance)}.`;
    return done(`${res.inserted} baru, ${res.duplicates} sudah ada, ${res.attached} cocok dengan bukti.${balance}`);
  }
  const form = new FormData();
  form.set("rowsJson", JSON.stringify(action.rows));
  const res = await bulkImportCashTransactions(form);
  if (res.error !== undefined) return fail(res.error);
  return done(`${res.insertedCount} transaksi masuk ke Arus Kas.`);
}

export function UploadCard({
  fileName,
  data,
  lookups,
  today,
  result,
  onResult,
}: {
  fileName: string;
  data: UploadData;
  lookups: Lookups;
  today: string;
  result: CardResult;
  onResult: (result: CardResult) => void;
}) {
  const [channelId, setChannelId] = useState("");
  const [accountId, setAccountId] = useState(lookups.accounts.length === 1 ? lookups.accounts[0].id : "");
  const [restock, setRestock] = useState(true);
  const [skipCancelled, setSkipCancelled] = useState(true);
  const [replaceLive, setReplaceLive] = useState(false);
  const [overlap, setOverlap] = useState<{ key: string; days: Overlap }>({ key: "", days: [] });
  const [busy, setBusy] = useState(false);

  const preview = useMemo(
    () => previewUpload(data, { channelId, accountId, restock, skipCancelled }, lookups, today),
    [data, channelId, accountId, restock, skipCancelled, lookups, today]
  );

  // Days in an order file that already have Rekap Live totals (double-count risk).
  const orderDates = preview.action?.kind === "orders" ? preview.action.dates.join(",") : "";
  const overlapKey = orderDates ? `${channelId}|${orderDates}` : "";
  useEffect(() => {
    if (!overlapKey) return;
    let stale = false;
    const [channel, dates] = overlapKey.split("|");
    getLiveOverlap(channel, dates.split(","))
      .then((days) => !stale && setOverlap({ key: overlapKey, days }))
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [overlapKey]);
  const checking = overlapKey !== "" && overlap.key !== overlapKey;
  const liveDays = overlap.key === overlapKey ? overlap.days : [];

  async function confirm() {
    if (!preview.action) return;
    setBusy(true);
    try {
      onResult(await runImport(preview.action, replaceLive ? liveDays.map((d) => d.date) : []));
    } catch {
      onResult({ status: "failed", message: "Koneksi terputus. Cek dulu di menu terkait sebelum mencoba lagi." });
    } finally {
      setBusy(false);
    }
  }

  const open = result.status === "pending";
  return (
    <CardShell title={preview.title} subtitle={fileName}>
      <CardLines lines={preview.lines} />
      {open && (
        <div className="mt-3 space-y-2">
          {needsChannel(data.kind) && (
            <CardSelect label="Channel" value={channelId} onChange={setChannelId} options={lookups.channels} placeholder="Pilih channel…" />
          )}
          {data.kind === "brimo" && (
            <CardSelect label="Akun" value={accountId} onChange={setAccountId} options={lookups.accounts} placeholder="Pilih akun…" />
          )}
          {data.kind === "orders" && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={skipCancelled} onChange={(e) => setSkipCancelled(e.target.checked)} className="size-4" />
              Lewati pesanan yang dibatalkan
            </label>
          )}
          {data.kind === "returns" && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} className="size-4" />
              Barang kembali ke stok (saat status Selesai)
            </label>
          )}
          {liveDays.length > 0 && (
            <div className="space-y-1 rounded-lg bg-warning/5 p-3">
              <p className="font-medium text-ink">Sudah ada Rekap Live di {liveDays.length} hari — bisa terhitung dua kali.</p>
              <p className="text-xs text-muted">
                {liveDays.map((d) => `${formatDate(d.date)}: ${d.qty} pcs, ${formatIDR(d.gross)}`).join(" · ")}
              </p>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={replaceLive} onChange={(e) => setReplaceLive(e.target.checked)} className="size-4" />
                Ganti rekap live hari itu dengan file ini (rekap dibatalkan, stok dikembalikan)
              </label>
            </div>
          )}
        </div>
      )}
      {preview.sample.length > 0 && (
        <details className="mt-3 text-xs text-muted">
          <summary className="cursor-pointer">Contoh isi (maks. 5 baris)</summary>
          <ul className="mt-1 space-y-0.5 break-words">
            {preview.sample.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </details>
      )}
      {open && <CardWarnings warnings={preview.warnings} />}
      <CardActions
        result={result}
        busy={busy}
        disabled={!preview.action || checking}
        confirmLabel="Impor"
        onConfirm={confirm}
        onCancel={() => onResult({ status: "cancelled", message: "Dibatalkan, tidak ada yang disimpan." })}
      />
    </CardShell>
  );
}
