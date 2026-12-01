import * as XLSX from "xlsx";

/** Rows of the Arus Kas template ("Template" sheet, else the first sheet). */
export function readCashSheet(data: ArrayBuffer | Uint8Array): Record<string, unknown>[] {
  const workbook = XLSX.read(data, { type: "array", cellDates: true });
  const sheet = workbook.Sheets["Template"] ?? workbook.Sheets[workbook.SheetNames[0]];
  // UTC: date cells must be read with the same clock cash-import.ts uses
  // (getUTC*). Without it, a browser in Jakarta read 1 Dec as 30 Nov.
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", UTC: true });
}
