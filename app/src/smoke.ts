import { db, tenantIdBySlug, withTenant } from "./db.js";

const tenantId = await tenantIdBySlug("demo");
if (!tenantId) throw new Error("tenant demo tidak ada");

const tanpaTenant = await db.selectFrom("products").select("sku").execute();
const denganTenant = await withTenant(tenantId, (trx) =>
  trx.selectFrom("products").select(["sku", "name"]).orderBy("sku").execute(),
);

console.log("tanpa tenant (harus 0):", tanpaTenant.length);
console.table(denganTenant);
await db.destroy();
