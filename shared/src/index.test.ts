import assert from "node:assert/strict";
import { test } from "node:test";
import { cartTotal, lineTotal, pickPrice, toBaseQty } from "./index.js";

const prices = [
  { tier: "ECER", minQty: "1.0000", price: "65000.00" },
  { tier: "GROSIR", minQty: "1.0000", price: "62000.00" },
  { tier: "GROSIR", minQty: "20.0000", price: "60000.00" },
];

test("konversi satuan", () => {
  assert.equal(toBaseQty(3, "40.000000"), "120.0000");
  assert.equal(toBaseQty("2.5", "100"), "250.0000");
  assert.throws(() => toBaseQty(0, 40));
});

test("harga bertingkat", () => {
  assert.equal(pickPrice(prices, 19, "GROSIR"), "62000.00");
  assert.equal(pickPrice(prices, 20, "GROSIR"), "60000.00");
  assert.equal(pickPrice(prices, 5, "KONTRAKTOR"), "65000.00");
  assert.equal(pickPrice(prices, "0.5", "ECER"), "65000.00", "qty di bawah 1 pakai harga dasar");
  assert.equal(pickPrice(prices, "0.5", "GROSIR"), "62000.00");
  assert.equal(pickPrice([{ tier: "GROSIR", minQty: "20", price: "60000.00" }], "0.5", "GROSIR"), null, "tanpa harga min 1 jangan pakai harga grosir");
  assert.equal(pickPrice([], 1, "ECER"), null);
});

test("total tanpa selisih pembulatan", () => {
  assert.equal(lineTotal({ qty: "0.1", unitPrice: "0.2" }), "0.02");
  assert.equal(lineTotal({ qty: "1.5", unitPrice: "1700.01" }), "2550.02");
  assert.deepEqual(cartTotal([{ qty: 3, unitPrice: 65000 }, { qty: 2, unitPrice: 9000, discount: 1000 }], 2000), {
    subtotal: "212000.00",
    discount: "2000.00",
    total: "210000.00",
  });
  assert.throws(() => cartTotal([{ qty: 1, unitPrice: 10 }], 11));
});
