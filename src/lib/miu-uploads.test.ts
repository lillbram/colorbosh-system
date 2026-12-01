import assert from "node:assert/strict";
import { test } from "node:test";
import * as XLSX from "xlsx";
import { TEMPLATE_HEADERS } from "./cash-import";
import { detectMapping, mergeOrderRows, resolveOrderRows } from "./order-import";
import { previewUpload, type Lookups, type UploadData, type UploadOptions } from "./miu/uploads";
import { readUpload } from "./miu/uploads-read";

const lookups: Lookups = {
  channels: [{ id: "ch", name: "TikTok Shop" }],
  accounts: [{ id: "ac", name: "BRI" }],
  categories: [{ id: "gj", name: "Gaji", kind: "expense" }],
  products: [{ id: "p1", name: "Cardigan", sku: "CK1" }],
  aliases: [],
};
const none: UploadOptions = { channelId: "", accountId: "", restock: true, skipCancelled: true };
const all: UploadOptions = { ...none, channelId: "ch", accountId: "ac" };

const xlsx = (sheets: Record<string, unknown[][]>) => {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
};
const csv = (rows: string[][]) => new TextEncoder().encode("﻿" + rows.map((r) => r.map((c) => `"${c}"`).join(",")).join("\n"));

function read(name: string, bytes: Uint8Array): UploadData {
  const result = readUpload(name, bytes, lookups);
  assert.equal(result.error, undefined, result.error);
  return (result as { data: UploadData }).data;
}

const ORDER_HEADERS = ["Order ID", "Seller SKU", "Quantity", "Created Time", "SKU Subtotal After Discount", "Order Status", "Buyer Username"];
const ORDERS = [
  ORDER_HEADERS,
  ["576461234567890123", "CK1", "2", "06/11/2026 16:18:50", "110000", "Completed", "pembeli_rahasia"],
  ["576461234567890123", "CK1", "1", "06/11/2026 16:18:50", "55000", "Completed", "pembeli_rahasia"],
  ["576461234567890124", "CK1", "1", "07/11/2026 08:00:00", "55000", "Cancelled", "x"],
  ["576461234567890125", "TIDAKADA", "1", "07/11/2026 08:00:00", "55000", "Completed", "x"],
];

test("TikTok order export: detected, merged, cancelled and unknown SKU skipped", () => {
  for (const data of [read("pesanan.csv", csv(ORDERS)), read("pesanan.xlsx", xlsx({ Sheet1: ORDERS }))]) {
    assert.ok(data.kind === "orders" && data.tiktok);
    const preview = previewUpload(data, all, lookups, "2026-12-01");
    assert.ok(preview.action?.kind === "orders");
    assert.deepEqual(preview.action.rows, [
      { orderRef: "576461234567890123", entryDate: "2026-11-06", productId: "p1", qty: 3, grossAmount: 165000 },
    ]);
    assert.ok(preview.warnings.some((w) => /tidakada/.test(w)));
    assert.equal(previewUpload(data, none, lookups, "2026-12-01").action, null);
  }
});

test("the note the AI sees has totals only, never buyers or order numbers", () => {
  const preview = previewUpload(read("pesanan.csv", csv(ORDERS)), all, lookups, "2026-12-01");
  assert.match(preview.note, /165\.000/);
  assert.doesNotMatch(preview.note, /pembeli_rahasia|57646/);
});

test("shared order parser matches the import page rules", () => {
  const { mapping, tiktok } = detectMapping(ORDER_HEADERS);
  assert.ok(tiktok);
  const records = ORDERS.slice(1).map((r) => Object.fromEntries(ORDER_HEADERS.map((h, i) => [h, r[i]])));
  const sku = new Map([["ck1", "p1"]]);
  assert.equal(mergeOrderRows(resolveOrderRows(records, mapping, sku, ORDER_HEADERS, false))[1].orderRef, "576461234567890124");
  assert.deepEqual(resolveOrderRows(records, { ...mapping, qty: "" }, sku, ORDER_HEADERS, true), []);
});

test("settlement workbook is recognised by its sheet", () => {
  const row = ["576461234567890123", "", "", "2026/11/06", "", "90000", "", "100000", "", "", "", "", "", "", "-10000"];
  const data = read("income.xlsx", xlsx({ "Detail pesanan": [["Order ID"], row] }));
  const preview = previewUpload(data, all, lookups, "2026-12-01");
  assert.ok(preview.action?.kind === "settlement");
  assert.deepEqual(preview.action.rows, [{ orderRef: "576461234567890123", subtotal: 100000, fee: 10000 }]);
});

test("return export keeps long ids and skips unknown products", () => {
  const head = ["Return Order ID", "Order ID", "Time Requested", "Return Quantity", "Return unit price", "Return Status", "Seller SKU", "Product Name"];
  const rows = [
    head,
    ["4035312345678901234", "576461234567890123", "06/11/2026 16:18:50", "2", "Rp54.048", "Completed", "CK1", "x"],
    ["4035312345678901235", "576461234567890124", "06/11/2026 16:18:50", "1", "Rp10.000", "Completed", "??", "??"],
  ];
  for (const data of [read("retur.csv", csv(rows)), read("retur.xlsx", xlsx({ Sheet1: rows }))]) {
    const preview = previewUpload(data, all, lookups, "2026-12-01");
    assert.ok(preview.action?.kind === "returns" && preview.action.rows.length === 1);
    assert.equal(preview.action.rows[0].externalReturnId, "4035312345678901234");
    assert.equal(preview.action.rows[0].refundAmount, 108096);
    assert.ok(!("sellerSku" in preview.action.rows[0]));
  }
});

test("BRImo statement needs an account and keeps descriptions out of the note", () => {
  const data = read(
    "mutasi.csv",
    csv([
      ["NOREK", "TGL_TRAN", "SEQ", "DESK_TRAN", "MUTASI_DEBET", "MUTASI_KREDIT", "SALDO_AKHIR_MUTASI"],
      ["123456789012345", "01/11/2026", "1", "TRANSFER KE ORANG RAHASIA", "50000", "0", "950000"],
    ])
  );
  assert.equal(previewUpload(data, none, lookups, "2026-12-01").action, null);
  const preview = previewUpload(data, all, lookups, "2026-12-01");
  assert.ok(preview.action?.kind === "brimo" && preview.action.statementBalance === 950000);
  assert.doesNotMatch(preview.note, /RAHASIA|123456789012345/);
});

test("cash template is recognised and invalid rows are reported", () => {
  const data = read(
    "kas.xlsx",
    xlsx({ Template: [TEMPLATE_HEADERS, ["01/11/2026", "Keluar", "BRI", "", "Lakban", 5000], ["01/11/2026", "Keluar", "Bank X", "", "y", 1]] })
  );
  const preview = previewUpload(data, none, lookups, "2026-12-01");
  assert.ok(preview.action?.kind === "cash" && preview.action.rows.length === 1);
  assert.equal(preview.action.rows[0].txnDate, "2026-11-01");
  assert.ok(preview.warnings.some((w) => /1 baris tidak valid/.test(w)));
});

test("unknown files are refused", () => {
  assert.match(readUpload("a.csv", csv([["foo", "bar"], ["1", "2"]]), lookups).error!, /tidak dikenali/);
  assert.match(readUpload("a.pdf", new Uint8Array(), lookups).error!, /Format/);
});

test("a file that declares fewer rows than it holds is still read in full", () => {
  const cells = (id: string) => [id, "Pesanan", "", "2026/11/06", "", "48000", "", "55000", "", "", "", "", "", "", "-7000"];
  const bytes = xlsx({ "Detail pesanan": [["ID Pesanan/Penyesuaian"], cells("576461234567890123"), cells("576461234567890124")] });

  // TikTok writes a <dimension> that stops early.
  const zip = XLSX.CFB.read(bytes, { type: "array" });
  const sheet = XLSX.CFB.find(zip, "/xl/worksheets/sheet1.xml")!;
  const xml = new TextDecoder().decode(sheet.content as Uint8Array);
  const short = xml.replace(/<dimension ref="[^"]*"\/>/, '<dimension ref="A1:O2"/>');
  assert.notEqual(short, xml);
  sheet.content = Buffer.from(short);
  sheet.size = sheet.content.length;
  const patched = new Uint8Array(XLSX.CFB.write(zip, { fileType: "zip", type: "array" }) as unknown as ArrayBuffer);

  const data = read("penyelesaian.xlsx", patched);
  assert.equal(data.kind, "settlement");
  assert.equal(data.kind === "settlement" && data.rows.length, 2);
});
