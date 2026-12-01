import assert from "node:assert/strict";
import { test } from "node:test";
import * as XLSX from "xlsx";
import { resolveCashRows, TEMPLATE_HEADERS } from "./cash-import";
import { readCashSheet } from "./cash-sheet";

/** An Excel date cell: days since 1899-12-30, shown with a date format. */
const dateCell = (y: number, m: number, d: number, hours = 0) => ({
  t: "n" as const,
  v: (Date.UTC(y, m - 1, d, hours) - Date.UTC(1899, 11, 30)) / 86_400_000,
  z: "dd/mm/yyyy",
});

test("Excel date cells keep their day in any timezone", (t) => {
  const original = process.env.TZ;
  t.after(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  const row = (date: unknown) => [date, "Keluar", "BRI", "", "x", 1000];
  const sheet = XLSX.utils.aoa_to_sheet([
    TEMPLATE_HEADERS,
    row(dateCell(2026, 12, 1)),
    row(dateCell(2026, 1, 1)),
    row(dateCell(2026, 8, 31, 23)),
    row("05/11/2026"),
  ]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Template");
  const file = new Uint8Array(XLSX.write(workbook, { type: "array", bookType: "xlsx" }));

  for (const zone of ["Asia/Jakarta", "UTC", "America/Los_Angeles"]) {
    process.env.TZ = zone;
    const dates = resolveCashRows(readCashSheet(file), [{ id: "a", name: "BRI" }], []).map((r) => r.txnDate);
    assert.deepEqual(dates, ["2026-12-01", "2026-01-01", "2026-08-31", "2026-11-05"], zone);
  }
});
