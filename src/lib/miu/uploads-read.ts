/**
 * Reads an uploaded spreadsheet in the browser and works out what it is, using
 * the same parsers and read settings as the import pages.
 */
import Papa from "papaparse";
import * as XLSX from "xlsx";
import { parseStatementRow } from "../brimo-statement";
import { resolveCashRows, TEMPLATE_HEADERS } from "../cash-import";
import { readCashSheet } from "../cash-sheet";
import { detectMapping } from "../order-import";
import { parseSettlementRows } from "../tiktok-settlement";
import { parseTikTokReturnRow } from "../tiktok-returns";
import type { Lookups, UploadData } from "./uploads";

export const UNKNOWN_FILE =
  "File ini tidak dikenali. Yang bisa dibaca: pesanan TikTok, laporan penyelesaian TikTok, retur TikTok, mutasi BRImo (.csv), dan template Arus Kas.";

type Result = { data: UploadData; error?: undefined } | { error: string };

export function readUpload(name: string, bytes: Uint8Array, lookups: Lookups): Result {
  const isCsv = /\.csv$/i.test(name);
  if (!isCsv && !/\.xlsx?$/i.test(name)) return { error: "Format harus .csv, .xlsx, atau foto." };

  let records: Record<string, unknown>[] = [];
  let headers: string[] = [];
  let workbook: XLSX.WorkBook | null = null;

  if (isCsv) {
    // Papa keeps long order ids as text.
    const parsed = Papa.parse<Record<string, unknown>>(new TextDecoder().decode(bytes).replace(/^﻿/, ""), {
      header: true,
      skipEmptyLines: true,
    });
    records = parsed.data;
    headers = parsed.meta.fields ?? [];
  } else {
    // nodim: TikTok files declare fewer rows than they hold, so size the sheet from its cells.
    workbook = XLSX.read(bytes, { type: "array", nodim: true });
    if (workbook.SheetNames.some((n) => n.trim().toLowerCase() === "detail pesanan")) {
      // Cells are text in this workbook; formatted strings keep long order ids exact.
      const raw = XLSX.read(bytes, { type: "array", raw: true, nodim: true });
      const sheet = raw.SheetNames.find((n) => n.trim().toLowerCase() === "detail pesanan")!;
      const grid = XLSX.utils.sheet_to_json<unknown[]>(raw.Sheets[sheet], { header: 1, raw: false, defval: "" });
      const rows = parseSettlementRows(grid);
      return rows.length ? { data: { kind: "settlement", rows } } : { error: "Tidak ada baris pesanan di sheet \"Detail pesanan\"." };
    }
    const first = workbook.Sheets["Template"] ?? workbook.Sheets[workbook.SheetNames[0]];
    records = XLSX.utils.sheet_to_json<Record<string, unknown>>(first, { defval: "" });
    headers = records.length ? Object.keys(records[0]) : [];
  }

  if (records.length === 0) return { error: "File kosong atau format tidak dikenali." };
  const lower = new Set(headers.map((h) => h.trim().toLowerCase()));

  if (lower.has("return order id")) {
    const source = workbook
      ? XLSX.utils.sheet_to_json<Record<string, unknown>>(
          XLSX.read(bytes, { type: "array", cellDates: false, nodim: true }).Sheets[workbook.SheetNames[0]],
          { raw: false, defval: "" }
        )
      : records;
    const parsed = source.map(parseTikTokReturnRow);
    const rows = parsed.flatMap((r) => (r.ok ? [r.row] : []));
    return { data: { kind: "returns", rows, invalid: parsed.length - rows.length } };
  }

  if (["tgl_tran", "mutasi_debet", "mutasi_kredit"].every((h) => lower.has(h))) {
    const parsed = records.map(parseStatementRow);
    const rows = parsed.flatMap((r) => (r.ok ? [r.row] : []));
    return { data: { kind: "brimo", rows, invalid: parsed.length - rows.length } };
  }

  if (TEMPLATE_HEADERS.every((h) => lower.has(h.toLowerCase()))) {
    const source = isCsv ? records : readCashSheet(bytes);
    return { data: { kind: "cash", rows: resolveCashRows(source, lookups.accounts, lookups.categories) } };
  }

  const { mapping, tiktok } = detectMapping(headers);
  if (Object.values(mapping).every(Boolean)) return { data: { kind: "orders", headers, records, mapping, tiktok } };
  return { error: UNKNOWN_FILE };
}
