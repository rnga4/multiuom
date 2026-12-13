import assert from "node:assert/strict";
import { test } from "node:test";
import { cents, money } from "./sales.js";

test("uang: rupiah (string/number) -> sen -> string", () => {
  assert.equal(money(cents("0.00")), "0.00");
  assert.equal(money(cents("0.05")), "0.05");
  assert.equal(money(cents("65000.00")), "65000.00");
  assert.equal(money(cents("1000000.00")), "1000000.00");
  assert.equal(money(cents(1e12)), "1000000000000.00");
});
