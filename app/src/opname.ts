import { toBaseQty } from "@multi-uom/shared";
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { requireAuth } from "./auth.js";
import { withTenant } from "./db.js";
import { calc, fail } from "./sales.js";

const SCALE = 4;
const ONE = 10n ** BigInt(SCALE);

/** "12.5000" -> 125000n (qty disimpan numeric(18,4)) */
function scaled(v: string): bigint {
  const neg = v.startsWith("-");
  const [i = "0", f = ""] = (neg ? v.slice(1) : v).split(".");
  const n = BigInt(i) * ONE + BigInt(f.padEnd(SCALE, "0").slice(0, SCALE));
  return neg ? -n : n;
}
function text(n: bigint): string {
  const neg = n < 0n;
  const a = neg ? -n : n;
  return `${neg ? "-" : ""}${a / ONE}.${String(a % ONE).padStart(SCALE, "0")}`;
}

const body = z.object({
  warehouseId: z.string().uuid(),
  note: z.string().trim().max(120).optional(),
  items: z
    .array(
      z.object({
        productUnitId: z.string().uuid(),
        /** hasil hitung fisik dalam satuan itu (0 = barang tidak ada) */
        qty: z.number().min(0).max(1e9),
        /** stok sistem (satuan dasar) yang dilihat saat menghitung; kalau sudah berubah, ditolak */
        expectedBase: z.string().regex(/^-?\d+(\.\d+)?$/).optional(),
      }),
    )
    .min(1, "belum ada produk yang dihitung")
    .max(500, "maksimal 500 produk per opname"),
});

export async function opnameRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  app.post("/stock/opname", async (req, reply) => {
    if (req.user.role === "cashier") return reply.code(403).send({ error: "forbidden" });
    const parsed = body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues.map((i) => i.message).join(", ") });
    const { warehouseId, note, items } = parsed.data;
    const { tid: tenant_id, sub: userId } = req.user;

    const result = await withTenant(tenant_id, async (trx) => {
      const wh = await trx
        .selectFrom("warehouses")
        .select(["id", "code"])
        .where("id", "=", warehouseId)
        .where("is_active", "=", true)
        .executeTakeFirst();
      if (!wh) fail(400, "gudang tidak aktif atau tidak ada");

      const unitIds = items.map((i) => i.productUnitId);
      const units = await sql<{
        unitId: string;
        productId: string;
        conversion: string;
        costPrice: string | null;
        trackStock: boolean;
        sku: string;
        name: string;
        baseUnit: string;
      }>`
        select pu.id as "unitId", pu.product_id as "productId", pu.conversion::text as conversion,
               p.cost_price::text as "costPrice", p.track_stock as "trackStock", p.sku, p.name, bu.code as "baseUnit"
        from product_units pu
        join products p on p.id = pu.product_id
        join units bu on bu.id = p.base_unit_id
        where pu.id = any(${unitIds}::uuid[])`.execute(trx);
      const byUnit = new Map(units.rows.map((u) => [u.unitId, u]));

      const seen = new Set<string>();
      const lines = items.map((it) => {
        const u = byUnit.get(it.productUnitId);
        if (!u) return fail(404, "satuan produk tidak ada");
        if (!u.trackStock) return fail(400, `${u.name} tidak memakai stok`);
        if (seen.has(u.productId)) return fail(400, `${u.name} dihitung dua kali, gabungkan jadi satu baris`);
        seen.add(u.productId);
        const countedBase = it.qty === 0 ? text(0n) : calc(() => toBaseQty(it.qty, u.conversion));
        return { ...it, ...u, countedBase };
      });

      // kunci produk (urut id, supaya tidak deadlock) sama seperti penjualan & penyesuaian
      const productIds = [...seen].sort();
      await trx.selectFrom("products").select("id").where("id", "in", productIds).orderBy("id").forNoKeyUpdate().execute();

      const cur = await sql<{ productId: string; qty: string }>`
        select product_id as "productId", coalesce(sum(quantity_base), 0)::text as qty
        from stock_movements
        where warehouse_id = ${wh.id} and product_id = any(${productIds}::uuid[])
        group by product_id`.execute(trx);
      const systemOf = new Map(cur.rows.map((r) => [r.productId, scaled(r.qty)]));

      const refId = crypto.randomUUID();
      const results: {
        productId: string;
        sku: string;
        name: string;
        unit: string;
        systemBase: string;
        countedBase: string;
        diffBase: string;
      }[] = [];

      for (const l of lines) {
        const system = systemOf.get(l.productId) ?? 0n;
        if (l.expectedBase !== undefined && scaled(l.expectedBase) !== system) {
          fail(409, `Stok ${l.name} berubah sejak dihitung (sekarang ${text(system)} ${l.baseUnit}). Cek ulang selisihnya.`);
        }
        const counted = scaled(l.countedBase);
        const diff = counted - system;
        if (diff !== 0n) {
          await trx
            .insertInto("stock_movements")
            .values({
              tenant_id,
              warehouse_id: wh.id,
              product_id: l.productId,
              quantity_base: text(diff),
              movement_type: "opname",
              ref_type: "stock_opname",
              ref_id: refId,
              unit_cost: l.costPrice,
              created_by: userId,
              note: `Opname: sistem ${text(system)} → fisik ${text(counted)} ${l.baseUnit}${note ? ` · ${note}` : ""}`,
            })
            .execute();
        }
        results.push({
          productId: l.productId,
          sku: l.sku,
          name: l.name,
          unit: l.baseUnit,
          systemBase: text(system),
          countedBase: text(counted),
          diffBase: text(diff),
        });
      }

      const changed = results.filter((r) => scaled(r.diffBase) !== 0n).length;
      await trx
        .insertInto("audit_logs")
        .values({
          tenant_id,
          user_id: userId,
          action: "stock.opname",
          entity: "stock_opname",
          entity_id: refId,
          new_data: JSON.stringify({ warehouseId: wh.id, counted: results.length, changed, note: note ?? null }),
        })
        .execute();
      return { refId, warehouseId: wh.id, warehouseCode: wh.code, counted: results.length, changed, results };
    });
    return reply.code(201).send(result);
  });
}
