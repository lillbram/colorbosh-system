import assert from "node:assert/strict";
import { test } from "node:test";
import { findOne } from "./miu/match";
import { withCardNotes } from "./miu/history";
import { planCash, planCashConfirm, planCashEdit, planSale, planStock, type CashRow, type Catalog, type Plan } from "./miu/plan";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const catalog: Catalog = {
  today: "2026-12-01",
  products: [
    { id: id(1), name: "Cardigan kerah ", sku: "CK1", price: 55000, stock: 10, hasOpening: true },
    { id: id(2), name: "Cardigan Shopee", sku: null, price: 45000, stock: 3, hasOpening: true },
    { id: id(3), name: "Tanktop", sku: null, price: 0, stock: 0, hasOpening: false },
  ],
  channels: [{ id: id(10), name: "Shopee", feePct: 6 }, { id: id(11), name: "TikTok Shop", feePct: 0 }],
  accounts: [{ id: id(20), name: "BRI" }],
  categories: [{ id: id(30), name: "Operasional", kind: "expense" }, { id: id(31), name: "Penjualan", kind: "income" }],
};

function ok(plan: Plan) {
  assert.equal(plan.error, undefined, plan.error);
  return plan as Extract<Plan, { payload: unknown }>;
}
const errorOf = (plan: Plan) => {
  assert.ok(plan.error, "expected an error");
  return plan.error!;
};

test("findOne matches exactly or asks, never guesses", () => {
  assert.equal(findOne(catalog.products, "cardigan kerah", "produk").item?.id, id(1));
  assert.equal(findOne(catalog.products, "ck1", "produk", (p) => p.sku).item?.id, id(1));
  assert.match(findOne(catalog.products, "cardigan", "produk").error!, /beberapa/);
  assert.match(findOne(catalog.products, "sweater", "produk").error!, /tidak ditemukan/);
  assert.ok(findOne(catalog.products, "cardigan kerah premium hitam", "produk").error);
  assert.ok(findOne(catalog.products, "  ", "produk").error);
});

test("planSale uses the catalog price and warns about stock", () => {
  const plan = ok(planSale({ channel: "shopee", items: [{ product: "Cardigan Shopee", qty: 5 }] }, catalog));
  assert.deepEqual(plan.payload, {
    kind: "sale",
    date: "2026-12-01",
    channelId: id(10),
    discount: 0,
    note: "",
    items: [{ productId: id(2), productName: "Cardigan Shopee", qty: 5, unitPrice: 45000 }],
  });
  assert.ok(plan.card.warnings.some((w) => /tercatat 3 pcs/.test(w)));
  assert.ok(plan.card.lines.some((l) => l.label === "Total" && /225\.000/.test(l.value)));
});

test("planSale rejects missing price, future date, and unsupported combinations", () => {
  const two = [{ product: "CK1", qty: 1 }, { product: "Cardigan Shopee", qty: 1 }];
  assert.match(errorOf(planSale({ channel: "Shopee", items: [{ product: "Tanktop", qty: 1 }] }, catalog)), /harga/);
  assert.match(errorOf(planSale({ channel: "Shopee", items: two, date: "2026-12-02" }, catalog)), /masa depan/);
  assert.match(errorOf(planSale({ channel: "Shopee", items: two, date: "2026-11-30" }, catalog)), /satu produk/);
  assert.match(errorOf(planSale({ channel: "Shopee", items: two, discount: 1000 }, catalog)), /Diskon/);
  assert.match(errorOf(planSale({ channel: "Shopee", items: [{ product: "CK1", qty: 1 }], discount: 55000 }, catalog)), /Diskon/);
  assert.ok(planSale({ channel: "Shopee", items: two }, catalog).error === undefined);
  assert.throws(() => planSale({ channel: "Shopee", items: [{ product: "CK1", qty: 1.5 }] }, catalog));
});

test("planSale merges the same product, but not at two prices", () => {
  const merged = ok(planSale({ channel: "Shopee", items: [{ product: "CK1", qty: 1 }, { product: "Cardigan kerah", qty: 2 }] }, catalog));
  assert.ok(merged.payload.kind === "sale" && merged.payload.items.length === 1 && merged.payload.items[0].qty === 3);
  assert.ok(errorOf(planSale({ channel: "Shopee", items: [{ product: "CK1", qty: 1 }, { product: "CK1", qty: 1, unitPrice: 1000 }] }, catalog)));
});

test("planStock computes the resulting count so the model does not have to", () => {
  const less = ok(planStock({ action: "kurangi", items: [{ product: "CK1", qty: 4 }] }, catalog));
  assert.ok(less.payload.kind === "stock_count");
  assert.deepEqual(less.payload.counts[0], { productId: id(1), productName: "Cardigan kerah", expected: 10, physical: 6 });
  assert.ok(errorOf(planStock({ action: "kurangi", items: [{ product: "CK1", qty: 11 }] }, catalog)));
  assert.ok(errorOf(planStock({ action: "hitung_fisik", items: [{ product: "CK1", qty: 10 }] }, catalog)));
  assert.ok(errorOf(planStock({ action: "stok_awal", items: [{ product: "CK1", qty: 5 }] }, catalog)));
  assert.equal(ok(planStock({ action: "stok_awal", items: [{ product: "Tanktop", qty: 5 }] }, catalog)).payload.kind, "stock_opening");
  assert.ok(errorOf(planStock({ action: "masuk", items: [{ product: "CK1", qty: 0 }] }, catalog)));
});

test("planCash picks the only account, or asks when there are several", () => {
  const plan = ok(planCash({ direction: "out", amount: 50000, description: "Lakban", category: "operasional" }, catalog));
  assert.ok(plan.payload.kind === "cash_new" && plan.payload.accountId === id(20) && plan.payload.categoryId === id(30));
  assert.deepEqual(plan.card.warnings, []);
  assert.ok(ok(planCash({ direction: "out", amount: 1, description: "x", category: "Penjualan" }, catalog)).card.warnings.length > 0);
  const two = { ...catalog, accounts: [...catalog.accounts, { id: id(21), name: "Kas Tunai" }] };
  assert.match(errorOf(planCash({ direction: "out", amount: 1, description: "x" }, two)), /akun/);
  assert.throws(() => planCash({ direction: "out", amount: -5, description: "x" }, catalog));
});

test("cash edit keeps untouched fields and refuses automatic rows", () => {
  const row: CashRow = {
    id: id(40), date: "2026-11-20", accountId: id(20), direction: "out", amount: 10000,
    categoryId: id(30), description: "TRF 1234567890", relatedType: "manual", status: "draft",
  };
  const plan = ok(planCashEdit({ transactionId: row.id, amount: 12000 }, catalog, row));
  assert.ok(plan.payload.kind === "cash_edit");
  assert.equal(plan.payload.after.description, "TRF 1234567890");
  assert.equal(plan.payload.after.amount, 12000);
  assert.ok(errorOf(planCashEdit({ transactionId: row.id }, catalog, row)));
  assert.ok(errorOf(planCashEdit({ transactionId: row.id, amount: 1 }, catalog, { ...row, relatedType: "salary" })));
  assert.ok(errorOf(planCashEdit({ transactionId: row.id, amount: 1 }, catalog, undefined)));
  assert.equal(ok(planCashConfirm({ transactionId: row.id }, catalog, row)).payload.kind, "cash_confirm");
  assert.ok(errorOf(planCashConfirm({ transactionId: row.id }, catalog, { ...row, status: "confirmed" })));
});

test("withCardNotes tells the model what happened to each card", () => {
  assert.equal(withCardNotes("hai"), "hai");
  const text = withCardNotes("Cek kartunya", [{ title: "Stok masuk", status: "done", message: "Tersimpan." }]);
  assert.match(text, /Stok masuk.*tersimpan — Tersimpan\./);
});
