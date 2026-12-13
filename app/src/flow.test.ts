import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import jwt from "@fastify/jwt";
import Fastify from "fastify";
import { db, tenantIdBySlug, withTenant } from "./db.js";
import { customerRoutes } from "./customers.js";
import { productRoutes } from "./products.js";
import { purchaseRoutes } from "./purchases.js";
import { salesRoutes } from "./sales.js";

// Integrasi ke DB dev (bukan DB terpisah). Penjualan selalu di-void di akhir, stok kembali.
// Pembelian belum bisa void, jadi test pembelian memakai produk TEST-PO agar data demo tetap bersih.
// Butuh tenant "demo" dari db/seed/dev.sql dan satu user owner.
after(() => db.destroy());

async function harness(t: TestContext, role: "owner" | "cashier" = "owner") {
  const app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register(salesRoutes);
  await app.register(productRoutes);
  await app.register(customerRoutes);
  await app.register(purchaseRoutes);
  t.after(() => app.close());

  const tid = await tenantIdBySlug("demo");
  assert.ok(tid, "tenant demo tidak ada (jalankan db/seed/dev.sql)");
  const owner = await withTenant(tid, (trx) =>
    trx.selectFrom("users").select("id").where("role", "=", "owner").executeTakeFirst(),
  );
  assert.ok(owner, "buat owner dulu: PW=... npm run create-user -w app -- demo <email> <nama>");

  const token = app.jwt.sign({ sub: owner.id, tid, role, typ: "access", ver: 1 });
  const call = (method: "GET" | "POST", url: string, body?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(body ? { payload: body } : {}) });
  const ownerToken = app.jwt.sign({ sub: owner.id, tid, role: "owner", typ: "access", ver: 1 });
  const asOwner = (method: "GET" | "POST", url: string) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${ownerToken}` } });
  const cashierToken = app.jwt.sign({ sub: owner.id, tid, role: "cashier", typ: "access", ver: 1 });
  const asCashier = (method: "GET" | "POST", url: string) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${cashierToken}` } });
  return {
    call,
    asOwner,
    asCashier,
    async semen() {
      const products = (await call("GET", "/products?q=SMN-001")).json();
      const p = products.find((x: { sku: string }) => x.sku === "SMN-001");
      assert.ok(p, "produk SMN-001 tidak ada");
      const unit = p.units.find((u: { isDefaultSale: boolean }) => u.isDefaultSale);
      const ecer = unit.prices.find((x: { tier: string; minQty: string }) => x.tier === "ECER" && Number(x.minQty) === 1);
      assert.ok(unit && ecer, "harga ECER min 1 tidak ada");
      return { product: p, unit, price: ecer.price as string };
    },
    async stock(sku = "SMN-001") {
      const response = (await call("GET", "/stock")).json() as { items: { sku: string; qtyBase: string }[] };
      return Number(response.items.find((r) => r.sku === sku)?.qtyBase ?? 0);
    },
  };
}

test("jual -> stok turun -> retry tidak dobel -> void -> stok kembali", async (t) => {
  const { call, semen, stock } = await harness(t);
  const { unit, price } = await semen();

  const before = await stock();
  const body = {
    id: crypto.randomUUID(),
    items: [{ productUnitId: unit.id, qty: 1, discount: 0 }],
    discount: 0,
    payment: { amount: Number(price), method: "cash" },
  };

  const first = await call("POST", "/sales", body);
  assert.equal(first.statusCode, 201, first.body);
  const sale = first.json();
  assert.equal(sale.total, price);
  assert.equal(await stock(), before - Number(unit.conversion), "stok harus turun 1 satuan");

  const retry = await call("POST", "/sales", body);
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.json().invoiceNo, sale.invoiceNo, "retry tidak boleh membuat transaksi baru");
  assert.equal(await stock(), before - Number(unit.conversion), "retry tidak boleh mengurangi stok lagi");

  const noId = await call("POST", "/sales", { ...body, id: undefined });
  assert.equal(noId.statusCode, 400, "id wajib: tanpa id, retry klien = transaksi dobel");

  const voided = await call("POST", `/sales/${sale.id}/void`, { reason: "uji integrasi" });
  assert.equal(voided.statusCode, 200, voided.body);
  assert.equal(await stock(), before, "void harus mengembalikan stok");
});

test("tempo: limit piutang, cicilan, lebih bayar ditolak", async (t) => {
  const { call, semen, stock } = await harness(t);
  const { unit, price } = await semen();

  const found = (await call("GET", "/customers?q=TEST-piutang")).json();
  const customer =
    found[0] ?? (await call("POST", "/customers", { name: "TEST-piutang", creditLimit: 100000, paymentTermDays: 7 })).json();
  const line = (qty: number) => [{ productUnitId: unit.id, qty, discount: 0 }];
  const before = await stock();

  // 2 sak (130rb) > limit 100rb
  const over = await call("POST", "/sales", { id: crypto.randomUUID(), customerId: customer.id, discount: 0, items: line(2) });
  assert.equal(over.statusCode, 409, over.body);
  assert.match(over.json().message ?? over.json().error, /limit piutang/);

  // 1 sak, bayar 30rb, sisa jadi piutang
  const created = await call("POST", "/sales", {
    id: crypto.randomUUID(),
    customerId: customer.id,
    discount: 0,
    items: line(1),
    payment: { amount: 30000, method: "cash" },
  });
  assert.equal(created.statusCode, 201, created.body);
  const sale = created.json();
  assert.equal(sale.outstanding, (Number(price) - 30000).toFixed(2));

  const rec = (await call("GET", "/receivables")).json();
  const row = rec.find((r: { saleId: string }) => r.saleId === sale.id);
  assert.ok(row, "piutang harus muncul");
  assert.equal(row.outstanding, sale.outstanding);

  const tooMuch = await call("POST", `/sales/${sale.id}/payments`, { id: crypto.randomUUID(), amount: 1e9, method: "cash" });
  assert.equal(tooMuch.statusCode, 400);

  const paid = await call("POST", `/sales/${sale.id}/payments`, {
    id: crypto.randomUUID(),
    amount: Number(sale.outstanding),
    method: "cash",
  });
  assert.equal(paid.statusCode, 201, paid.body);
  const rec2 = (await call("GET", "/receivables")).json();
  assert.equal(
    rec2.find((r: { saleId: string }) => r.saleId === sale.id),
    undefined,
    "piutang lunas harus hilang dari daftar",
  );

  const voided = await call("POST", `/sales/${sale.id}/void`);
  assert.equal(voided.statusCode, 200, voided.body);
  assert.equal(await stock(), before, "void harus mengembalikan stok");
});

test("kasir tidak bisa memilih tingkat harga sendiri", async (t) => {
  const { call, asOwner, semen, stock } = await harness(t, "cashier");
  const { unit, price } = await semen();
  const before = await stock();

  const sale = await call("POST", "/sales", {
    id: crypto.randomUUID(),
    discount: 0,
    tier: "GROSIR",
    items: [{ productUnitId: unit.id, qty: 1, discount: 0 }],
    payment: { amount: Number(price), method: "cash" },
  });
  assert.equal(sale.statusCode, 201, sale.body);
  assert.equal(sale.json().total, price, "kasir harus kena harga default (ECER), bukan GROSIR");

  const created = sale.json();
  const forbidden = await call("POST", `/sales/${created.id}/void`);
  assert.equal(forbidden.statusCode, 403, "kasir tidak boleh void");
  await asOwner("POST", `/sales/${created.id}/void`);
  assert.equal(await stock(), before);
});

test("pembelian: stok masuk, harga pokok, hutang, cicilan", async (t) => {
  const { call, asOwner, asCashier, stock } = await harness(t);

  const find = async () =>
    (await call("GET", "/products?q=TEST-PO")).json().find((p: { sku: string }) => p.sku === "TEST-PO");
  let product = await find();
  if (!product) {
    const made = await call("POST", "/products", {
      sku: "TEST-PO",
      name: "TEST-PO barang",
      baseUnit: "kg",
      units: [{ unit: "kg", conversion: 1, isDefaultSale: true, prices: [{ tier: "ECER", minQty: 1, price: 1500 }] }],
    });
    assert.equal(made.statusCode, 201, made.body);
    product = await find();
  }
  const unit = product.units.find((u: { unit: string }) => u.unit === "kg");
  assert.ok(unit, "satuan kg tidak ada");

  const suppliers = (await call("GET", "/suppliers?q=TEST-supplier")).json();
  const supplier =
    suppliers[0] ?? (await call("POST", "/suppliers", { name: "TEST-supplier" })).json();

  const before = await stock("TEST-PO");
  const body = {
    id: crypto.randomUUID(),
    supplierId: supplier.id,
    items: [{ productUnitId: unit.id, qty: 2, unitCost: 1000 }],
    payment: { amount: 500, method: "cash" },
  };

  const created = await call("POST", "/purchases", body);
  assert.equal(created.statusCode, 201, created.body);
  const po = created.json();
  assert.equal(po.total, "2000.00");
  assert.equal(po.outstanding, "1500.00");
  assert.equal(await stock("TEST-PO"), before + 2, "stok harus naik 2 kg");

  const retry = await call("POST", "/purchases", body);
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.json().poNo, po.poNo, "retry tidak boleh membuat pembelian baru");
  assert.equal(await stock("TEST-PO"), before + 2, "retry tidak boleh menambah stok lagi");

  const after = (await call("GET", "/products?q=TEST-PO")).json().find((p: { sku: string }) => p.sku === "TEST-PO");
  assert.equal(Number(after.costPrice), 1000, "harga pokok = harga beli terakhir per satuan dasar");

  const payables = (await call("GET", "/payables")).json();
  assert.equal(payables.find((r: { purchaseId: string }) => r.purchaseId === po.id)?.outstanding, "1500.00");

  const tooMuch = await call("POST", `/purchases/${po.id}/payments`, { id: crypto.randomUUID(), amount: 9999, method: "cash" });
  assert.equal(tooMuch.statusCode, 400);

  const paid = await call("POST", `/purchases/${po.id}/payments`, { id: crypto.randomUUID(), amount: 1500, method: "transfer" });
  assert.equal(paid.statusCode, 201, paid.body);
  assert.equal(paid.json().outstanding, "0.00");
  const payables2 = (await call("GET", "/payables")).json();
  assert.equal(
    payables2.find((r: { purchaseId: string }) => r.purchaseId === po.id),
    undefined,
    "hutang lunas harus hilang dari daftar",
  );

  const detail = (await call("GET", `/purchases/${po.id}`)).json();
  assert.equal(detail.items[0].unit, "kg");
  assert.equal(detail.payments.length, 2);

  const kasir = await asCashier("POST", `/purchases/${po.id}/void`);
  assert.equal(kasir.statusCode, 403, "kasir tidak boleh void pembelian");

  const voided = await asOwner("POST", `/purchases/${po.id}/void`);
  assert.equal(voided.statusCode, 200, voided.body);
  assert.equal(await stock("TEST-PO"), before, "void pembelian harus mengembalikan stok");
  const payables3 = (await call("GET", "/payables")).json();
  assert.equal(payables3.find((r: { purchaseId: string }) => r.purchaseId === po.id), undefined);
  const again = await asOwner("POST", `/purchases/${po.id}/void`);
  assert.equal(again.statusCode, 409, "void dua kali harus ditolak");
  const voidedDetail = (await call("GET", `/purchases/${po.id}`)).json();
  assert.equal(voidedDetail.status, "cancelled");
});
