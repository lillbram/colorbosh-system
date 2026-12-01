"use client";

import { useState } from "react";
import Link from "next/link";
import { saveReceiptTransaction, type ReceiptAnalysis } from "@/app/(dashboard)/cash-flow/receipt/actions";
import { formatDate, formatIDR } from "@/lib/format";
import type { Lookups } from "@/lib/miu/uploads";
import { describeReceipt } from "@/lib/receipt-describe";
import type { ExtractedReceipt } from "@/lib/receipt-parser";
import { CardActions, CardLines, CardSelect, CardShell, CardWarnings, type CardResult } from "./card-parts";

export type ScannedReceipt = { path: string; extracted: ExtractedReceipt; analysis: ReceiptAnalysis };

export function ReceiptCard({
  receipt,
  lookups,
  result,
  onResult,
}: {
  receipt: ScannedReceipt;
  lookups: Lookups;
  result: CardResult;
  onResult: (result: CardResult) => void;
}) {
  const { path, extracted, analysis } = receipt;
  const [accountId, setAccountId] = useState(analysis.accountId ?? "");
  const [categoryId, setCategoryId] = useState(analysis.categoryId ?? "");
  const [periodMonth, setPeriodMonth] = useState(analysis.periodMonth ?? "");
  const [busy, setBusy] = useState(false);

  const txnDate = extracted.datetime?.slice(0, 10) ?? "";
  const unsure = extracted.confidence < 0.6;
  const status = analysis.needsReview || unsure ? "draft" : "confirmed";
  const description = describeReceipt(extracted);
  const counterparty = (extracted.direction === "out" ? extracted.recipientName : extracted.senderName) ?? "";
  const categories = lookups.categories.filter((c) => c.kind === (extracted.direction === "in" ? "income" : "expense"));
  const isSalary = categories.find((c) => c.id === categoryId)?.name === "Gaji";
  const editHref = `/cash-flow/receipt?inbox=${encodeURIComponent(path)}`;

  const warnings = [
    ...(analysis.duplicate
      ? [`Bukti ini sudah tercatat (${formatDate(analysis.duplicate.txnDate)}, ${formatIDR(analysis.duplicate.amount)}).`]
      : []),
    ...(!extracted.amount || !txnDate ? ["Nominal atau tanggal tidak terbaca. Isi lewat halaman Upload Bukti."] : []),
    ...(unsure ? ["Hasil baca kurang yakin. Cocokkan dengan foto."] : []),
    ...(status === "draft" ? ["Akan disimpan sebagai 'Perlu dicek'."] : []),
  ];

  async function confirm() {
    setBusy(true);
    const form = new FormData();
    const fields = {
      txnDate,
      accountId,
      direction: extracted.direction,
      amount: String(extracted.amount ?? ""),
      adminFee: String(extracted.direction === "out" ? extracted.adminFee : 0),
      categoryId,
      description,
      counterparty,
      bankRef: extracted.bankRef ?? "",
      periodMonth: isSalary ? periodMonth : "",
      proofPath: path,
      status,
    };
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    try {
      const res = await saveReceiptTransaction(form);
      onResult(
        res.ok
          ? { status: "done", message: "Tersimpan di Arus Kas beserta foto buktinya." }
          : { status: "failed", message: res.error }
      );
    } catch {
      onResult({ status: "failed", message: "Koneksi terputus. Cek Arus Kas sebelum mencoba lagi." });
    } finally {
      setBusy(false);
    }
  }

  const open = result.status === "pending";
  return (
    <CardShell title={`Bukti transfer: ${extracted.direction === "out" ? "Uang Keluar" : "Uang Masuk"}`}>
      <CardLines
        lines={[
          { label: "Nominal", value: extracted.amount ? formatIDR(extracted.amount) : "(tidak terbaca)" },
          ...(extracted.direction === "out" && extracted.adminFee > 0
            ? [{ label: "Biaya admin", value: formatIDR(extracted.adminFee) }]
            : []),
          { label: "Tanggal", value: txnDate ? formatDate(txnDate) : "(tidak terbaca)" },
          { label: "Keterangan", value: description },
          ...(extracted.bankRef ? [{ label: "No. Ref", value: extracted.bankRef }] : []),
        ]}
      />
      {open && (
        <div className="mt-3 space-y-2">
          <CardSelect label="Akun" value={accountId} onChange={setAccountId} options={lookups.accounts} placeholder="Pilih akun…" />
          <CardSelect label="Kategori" value={categoryId} onChange={setCategoryId} options={categories} placeholder="Tanpa kategori" allowEmpty />
          {isSalary && (
            <label className="block">
              <span className="text-muted">Gaji untuk bulan</span>
              <input
                type="month"
                value={periodMonth}
                onChange={(e) => setPeriodMonth(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-border bg-white px-3 text-sm"
              />
            </label>
          )}
          <Link href={editHref} className="inline-block font-medium text-primary-600 hover:underline">
            Ubah isian di Upload Bukti
          </Link>
        </div>
      )}
      {open && <CardWarnings warnings={warnings} />}
      <CardActions
        result={result}
        busy={busy}
        disabled={!extracted.amount || !txnDate || !accountId || !!analysis.duplicate}
        onConfirm={confirm}
        onCancel={() => onResult({ status: "cancelled", message: "Dibatalkan, tidak ada yang disimpan." })}
      />
    </CardShell>
  );
}
