import assert from "node:assert/strict";
import { test } from "node:test";
import jwt from "@fastify/jwt";
import Fastify from "fastify";
import { db, tenantIdBySlug, withTenant } from "./db.js";
import { productRoutes } from "./products.js";
import { salesRoutes } from "./sales.js";

// Integrasi ke DB dev (bukan DB terpisah): transaksi selalu di-void di akhir, stok kembali.
// Butuh tenant "demo" dari db/seed/dev.sql dan satu user owner.
test("jual -> stok turun -> retry tidak dobel -> void -> stok kembali", async (t) => {
  const app = Fastify();
  await app.register(jwt, { secret: process.env.JWT_SECRET! });
  await app.register(salesRoutes);
  await app.register(productRoutes);
  t.after(async () => {
    await app.close();
    await db.destroy();
  });

  const tid = await tenantIdBySlug("demo");
  assert.ok(tid, "tenant demo tidak ada (jalankan db/seed/dev.sql)");
  const owner = await withTenant(tid, (trx) =>
    trx.selectFrom("users").select("id").where("role", "=", "owner").executeTakeFirst(),
  );
  assert.ok(owner, "buat owner dulu: PW=... npm run create-user -w app -- demo <email> <nama>");

  const token = app.jwt.sign({ sub: owner.id, tid, role: "owner", typ: "access" });
  const call = (method: "GET" | "POST", url: string, payload?: object) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });

  const products = (await call("GET", "/products?q=SMN-001")).json();
  const semen = products.find((p: { sku: string }) => p.sku === "SMN-001");
  assert.ok(semen, "produk SMN-001 tidak ada");
  const unit = semen.units.find((u: { isDefaultSale: boolean }) => u.isDefaultSale);
  assert.ok(unit, "satuan jual default tidak ada");

  const ecer = unit.prices.find((p: { tier: string; minQty: string }) => p.tier === "ECER" && Number(p.minQty) === 1);
  assert.ok(ecer, "harga ECER min 1 tidak ada");

  const stockOf = async () => {
    const rows = (await call("GET", "/stock")).json();
    return Number(rows.find((r: { sku: string }) => r.sku === "SMN-001").qtyBase);
  };

  const before = await stockOf();
  const body = {
    id: crypto.randomUUID(),
    items: [{ productUnitId: unit.id, qty: 1, discount: 0 }],
    discount: 0,
    payment: { amount: Number(ecer.price), method: "cash" },
  };

  const first = await call("POST", "/sales", body);
  assert.equal(first.statusCode, 201, first.body);
  const sale = first.json();
  assert.equal(sale.total, ecer.price);
  assert.equal(await stockOf(), before - Number(unit.conversion), "stok harus turun 1 satuan");

  const retry = await call("POST", "/sales", body);
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.json().invoiceNo, sale.invoiceNo, "retry tidak boleh membuat transaksi baru");
  assert.equal(await stockOf(), before - Number(unit.conversion), "retry tidak boleh mengurangi stok lagi");

  const noId = await call("POST", "/sales", { ...body, id: undefined });
  assert.equal(noId.statusCode, 400, "id wajib: tanpa id, retry klien = transaksi dobel");

  const voided = await call("POST", `/sales/${sale.id}/void`, { reason: "uji integrasi" });
  assert.equal(voided.statusCode, 200, voided.body);
  assert.equal(await stockOf(), before, "void harus mengembalikan stok");
});
