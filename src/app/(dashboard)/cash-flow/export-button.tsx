"use client";

import * as XLSX from "xlsx";
import { FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";

export type ExportRow = {
  /** YYYY-MM-DD */
  txnDate: string;
  account: string;
  direction: "in" | "out";
  category: string;
  description: string;
  amount: number;
  draft: boolean;
};

/** YYYY-MM-DD → DD/MM/YYYY without Date, so the browser's timezone cannot shift the day. */
function toDisplayDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

/** Exports exactly the rows shown on the page (account and filter included). */
export function ExportButton({
  rows,
  balances,
  fileSuffix,
}: {
  rows: ExportRow[];
  balances: { name: string; balance: number }[];
  fileSuffix: string;
}) {
  function download() {
    const sheet = XLSX.utils.json_to_sheet(
      rows.map((r) => ({
        Tanggal: toDisplayDate(r.txnDate),
        Akun: r.account,
        Arah: r.direction === "in" ? "Masuk" : "Keluar",
        Kategori: r.category,
        Keterangan: r.description,
        Nominal: r.amount,
        Status: r.draft ? "Perlu dicek" : "Dikonfirmasi",
      }))
    );
    sheet["!cols"] = [{ wch: 12 }, { wch: 18 }, { wch: 8 }, { wch: 20 }, { wch: 44 }, { wch: 16 }, { wch: 14 }];

    const balanceSheet = XLSX.utils.json_to_sheet(
      balances.map((b) => ({ Akun: b.name, Saldo: b.balance }))
    );
    balanceSheet["!cols"] = [{ wch: 24 }, { wch: 18 }];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "Arus Kas");
    XLSX.utils.book_append_sheet(workbook, balanceSheet, "Saldo Akun");
    XLSX.writeFile(workbook, `arus-kas-${fileSuffix}.xlsx`);
  }

  return (
    <Button variant="outline" size="sm" onClick={download} disabled={rows.length === 0} title="Unduh transaksi yang sedang tampil">
      <FileDown className="size-4" />
      Ekspor Excel
    </Button>
  );
}
