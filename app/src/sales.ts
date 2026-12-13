import { cartTotal, lineTotal, pickPrice, toBaseQty } from "@multi-uom/shared";
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { requireAuth } from "./auth.js";
import { withTenant } from "./db.js";

const amount = z.number().min(0).max(1e12);
const createBody = z.object({
  id: z.string().uuid(), // wajib dari kasir: kirim ulang tidak dobel
  warehouseId: z.string().uuid().optional(),
  customerId: z.string().uuid().optional(),
  tier: z.string().min(1).max(20).optional(),
  discount: amount.default(0),
  items: z
    .array(z.object({ productUnitId: z.string().uuid(), qty: z.number().min(0.0001).max(1e9), discount: amount.default(0) }))
    .min(1)
    .max(200)
    .refine((items) => new Set(items.map((i) => i.productUnitId)).size === items.length, "item dobel, gabungkan qty"),
  payment: z.object({ amount: z.number().positive().max(1e12), method: z.enum(["cash", "transfer", "qris", "other"]) }).optional(),
});
const params = z.object({ id: z.string().uuid() });
const voidBody = z.object({ reason: z.string().trim().max(200).optional() });
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
const listQuery = z.object({
  q: z.string().trim().max(100).default(""),
  from: dateOnly.optional(),
  to: dateOnly.optional(),
  status: z.enum(["all", "completed", "void"]).default("all"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
}).refine((query) => !query.from || !query.to || query.from <= query.to, "tanggal awal melewati tanggal akhir");

export function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode });
}
/** error hitungan dari package shared = salah input */
export function calc<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    return fail(400, err instanceof Error ? err.message : "hitungan tidak valid");
  }
}
/** uang -> sen (bigint) */
export const cents = (v: string | number) => BigInt(lineTotal({ qty: 1, unitPrice: v }).replace(".", ""));
export const money = (c: bigint) => `${c / 100n}.${(c % 100n).toString().padStart(2, "0")}`;

export async function salesRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  app.post("/sales", async (req, reply) => {
    if (req.user.role === "warehouse") return reply.code(403).send({ error: "forbidden" });
    const body = createBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues.map((i) => i.message).join(", ") });
    const b = body.data;
    const { tid: tenant_id, sub: userId } = req.user;
    const saleId = b.id;

    const result = await withTenant(tenant_id, async (trx) => {
      // kiriman ulang dengan id sama antre di sini
      await sql`select pg_advisory_xact_lock(hashtextextended(${saleId}, 0))`.execute(trx);
      const existing = await trx.selectFrom("sales").select(["id", "invoice_no", "total", "status"]).where("id", "=", saleId).executeTakeFirst();
      if (existing) return { duplicate: true, id: existing.id, invoiceNo: existing.invoice_no, total: existing.total, status: existing.status };

      const warehouse = b.warehouseId
        ? await trx.selectFrom("warehouses").select("id").where("id", "=", b.warehouseId).where("is_active", "=", true).executeTakeFirst()
        : await trx.selectFrom("warehouses").select("id").where("is_default", "=", true).where("is_active", "=", true).executeTakeFirst();
      if (!warehouse) fail(400, b.warehouseId ? "gudang tidak aktif atau tidak ada" : "gudang default belum ada");

      const customer = b.customerId
        ? await trx.selectFrom("customers").selectAll().where("id", "=", b.customerId).where("is_active", "=", true).forUpdate().executeTakeFirst()
        : undefined;
      if (b.customerId && !customer) fail(400, "pelanggan tidak ada");

      const tiers = await trx.selectFrom("price_tiers").select(["id", "code"]).execute();
      const defaultTier = await trx.selectFrom("price_tiers").select(["id", "code"]).where(sql<boolean>`is_default`).executeTakeFirstOrThrow();
      // kasir tidak memilih tingkat harga; ikut pelanggan atau default. owner/admin boleh override.
      const canPickTier = req.user.role === "owner" || req.user.role === "admin";
      const tier =
        canPickTier && b.tier
          ? (tiers.find((t) => t.code === b.tier) ?? fail(400, `tingkat harga ${b.tier} tidak ada`))
          : (tiers.find((t) => t.id === customer?.price_tier_id) ?? defaultTier);

      const units = await trx
        .selectFrom("product_units")
        .innerJoin("products", "products.id", "product_units.product_id")
        .select(["product_units.id", "product_units.product_id", "product_units.conversion", "products.name", "products.cost_price", "products.track_stock"])
        .where("product_units.id", "in", b.items.map((i) => i.productUnitId))
        .where("products.is_active", "=", true)
        .execute();
      const prices = await trx
        .selectFrom("product_prices")
        .innerJoin("price_tiers", "price_tiers.id", "product_prices.price_tier_id")
        .select(["product_prices.product_unit_id", "price_tiers.code as tier", "product_prices.min_qty as minQty", "product_prices.price"])
        .where("product_prices.product_unit_id", "in", b.items.map((i) => i.productUnitId))
        .execute();

      // harga & konversi SELALU dari server, bukan dari client
      const lines = b.items.map((item) => {
        const unit = units.find((u) => u.id === item.productUnitId) ?? fail(400, "satuan produk tidak ada");
        const unitPrice =
          calc(() => pickPrice(prices.filter((p) => p.product_unit_id === unit.id), item.qty, tier.code, defaultTier.code)) ??
          fail(400, `harga ${unit.name} belum di-set`);
        return {
          unit,
          qty: item.qty,
          discount: item.discount,
          unitPrice,
          qtyBase: calc(() => toBaseQty(item.qty, unit.conversion)),
          total: calc(() => lineTotal({ qty: item.qty, unitPrice, discount: item.discount })),
        };
      });
      const totals = calc(() => cartTotal(lines, b.discount));

      // diskon (header + per item) dibatasi 5% dari harga kotor untuk selain owner/admin
      const lineDiscounts = lines.reduce((sum, l) => sum + cents(l.discount), 0n);
      const discountC = cents(totals.discount) + lineDiscounts;
      const grossC = cents(totals.subtotal) + lineDiscounts;
      const unlimitedDiscount = req.user.role === "owner" || req.user.role === "admin";
      if (!unlimitedDiscount && discountC * 100n > grossC * 5n) fail(403, "diskon kasir maksimal 5% dari total, minta owner/admin");

      // kunci produk (urut id, anti deadlock) lalu cek stok
      const stocked = [...new Set(lines.filter((l) => l.unit.track_stock).map((l) => l.unit.product_id))].sort();
      for (const productId of stocked) {
        await trx.selectFrom("products").select("id").where("id", "=", productId).forNoKeyUpdate().execute();
        const needed = lines.filter((l) => l.unit.product_id === productId);
        const sum = sql`${sql.join(needed.map((l) => sql`${l.qtyBase}::numeric`), sql` + `)}`;
        const { rows } = await sql<{ ok: boolean }>`
          select coalesce(sum(quantity_base), 0) >= ${sum} as ok from stock_movements
          where product_id = ${productId} and warehouse_id = ${warehouse.id}`.execute(trx);
        if (!rows[0]?.ok) fail(409, `stok ${needed[0]?.unit.name} tidak cukup`);
      }

      const total = cents(totals.total);
      const tendered = b.payment ? cents(b.payment.amount) : 0n;
      if (tendered > total && b.payment?.method !== "cash") fail(400, "pembayaran non-tunai melebihi total");
      const paid = tendered > total ? total : tendered;
      const debt = total - paid;

      let dueDate: string | null = null;
      if (debt > 0n) {
        if (!customer) fail(400, "pembeli umum wajib bayar lunas");
        const { rows } = await sql<{ owed: string; due: string }>`
          select coalesce(sum(outstanding), 0)::numeric(18,2)::text as owed,
                 (current_date + ${customer.payment_term_days}::int)::text as due
          from v_receivables where customer_id = ${customer.id}`.execute(trx);
        if (cents(rows[0]?.owed ?? "0") + debt > cents(customer.credit_limit)) fail(409, "melebihi limit piutang");
        dueDate = rows[0]?.due ?? null;
      }

      const invoiceNo = `INV-${new Date().toLocaleDateString("sv-SE").replaceAll("-", "")}-${saleId.replaceAll("-", "").slice(-8).toUpperCase()}`;
      await trx
        .insertInto("sales")
        .values({
          id: saleId,
          tenant_id,
          invoice_no: invoiceNo,
          warehouse_id: warehouse.id,
          customer_id: customer?.id ?? null,
          cashier_id: userId,
          price_tier_id: tier.id,
          subtotal: totals.subtotal,
          discount: totals.discount,
          total: totals.total,
          due_date: dueDate,
        })
        .execute();

      await trx
        .insertInto("sale_items")
        .values(
          lines.map((l) => ({
            tenant_id,
            sale_id: saleId,
            product_id: l.unit.product_id,
            product_unit_id: l.unit.id,
            qty: l.qty,
            qty_base: l.qtyBase,
            unit_price: l.unitPrice,
            discount: l.discount,
            line_total: l.total,
            cost_base: l.unit.cost_price,
          })),
        )
        .execute();

      const moving = lines.filter((l) => l.unit.track_stock);
      if (moving.length) {
        await trx
          .insertInto("stock_movements")
          .values(
            moving.map((l) => ({
              tenant_id,
              warehouse_id: warehouse.id,
              product_id: l.unit.product_id,
              quantity_base: `-${l.qtyBase}`,
              movement_type: "sale_out" as const,
              ref_type: "sale",
              ref_id: saleId,
              unit_cost: l.unit.cost_price,
              created_by: userId,
            })),
          )
          .execute();
      }

      if (b.payment && paid > 0n) {
        await trx
          .insertInto("payments")
          .values({ tenant_id, sale_id: saleId, customer_id: customer?.id ?? null, amount: money(paid), method: b.payment.method, received_by: userId })
          .execute();
      }

      if (discountC > 0n) {
        await trx
          .insertInto("audit_logs")
          .values({
            tenant_id,
            user_id: userId,
            action: "sale.discount",
            entity: "sales",
            entity_id: saleId,
            new_data: JSON.stringify({ discount: money(discountC), gross: money(grossC) }),
          })
          .execute();
      }

      return {
        duplicate: false,
        id: saleId,
        invoiceNo,
        total: totals.total,
        change: money(tendered - paid),
        outstanding: money(debt),
      };
    });

    return reply.code(result.duplicate ? 200 : 201).send(result);
  });

  app.post("/sales/:id/void", async (req, reply) => {
    if (req.user.role !== "owner" && req.user.role !== "admin") return reply.code(403).send({ error: "forbidden" });
    const p = params.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "id tidak valid" });
    const b = voidBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "input tidak valid" });
    const { tid: tenant_id, sub: userId } = req.user;
    const { id } = p.data;

    await withTenant(tenant_id, async (trx) => {
      const sale = await trx.selectFrom("sales").select("status").where("id", "=", id).forUpdate().executeTakeFirst();
      if (!sale) fail(404, "transaksi tidak ada");
      if (sale.status !== "completed") fail(409, "transaksi sudah void");

      await trx.updateTable("sales").set({ status: "void" }).where("id", "=", id).execute();
      await trx.updateTable("payments").set({ voided_at: new Date() }).where("sale_id", "=", id).where("voided_at", "is", null).execute();
      // riwayat stok tidak dihapus: tulis kebalikannya
      await sql`
        insert into stock_movements (tenant_id, warehouse_id, product_id, quantity_base, movement_type, ref_type, ref_id, unit_cost, created_by)
        select tenant_id, warehouse_id, product_id, -quantity_base, 'void_reversal', ref_type, ref_id, unit_cost, ${userId}
        from stock_movements where ref_type = 'sale' and ref_id = ${id} and movement_type = 'sale_out'`.execute(trx);
      await trx
        .insertInto("audit_logs")
        .values({
          tenant_id,
          user_id: userId,
          action: "sale.void",
          entity: "sales",
          entity_id: id,
          new_data: b.data.reason ? JSON.stringify({ reason: b.data.reason }) : null,
        })
        .execute();
    });
    return { ok: true };
  });

  app.get("/sales", async (req, reply) => {
    const query = listQuery.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "input tidak valid" });
    const { q, from, to, status, limit, offset } = query.data;
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    return withTenant(req.user.tid, (trx) => {
      let select = trx
        .selectFrom("sales")
        .leftJoin("customers", "customers.id", "sales.customer_id")
        .select([
          "sales.id",
          "sales.invoice_no as invoiceNo",
          "sales.sold_at as soldAt",
          "sales.total",
          "sales.status",
          "customers.name as customer",
        ])
        .orderBy("sales.sold_at", "desc")
        .limit(limit)
        .offset(offset);
      if (q) select = select.where((eb) => eb.or([eb("sales.invoice_no", "ilike", like), eb("customers.name", "ilike", like)]));
      if (status !== "all") select = select.where("sales.status", "=", status);
      if (from) select = select.where(sql<boolean>`(sales.sold_at at time zone 'Asia/Jakarta')::date >= ${from}::date`, "=", true);
      if (to) select = select.where(sql<boolean>`(sales.sold_at at time zone 'Asia/Jakarta')::date <= ${to}::date`, "=", true);
      return select.execute();
    });
  });

  app.get("/sales/:id", async (req, reply) => {
    const p = params.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "id tidak valid" });
    return withTenant(req.user.tid, async (trx) => {
      const sale = await trx
        .selectFrom("sales")
        .leftJoin("customers", "customers.id", "sales.customer_id")
        .select([
          "sales.id",
          "sales.invoice_no as invoiceNo",
          "sales.sold_at as soldAt",
          "sales.subtotal",
          "sales.discount",
          "sales.total",
          "sales.status",
          "sales.due_date as dueDate",
          "customers.name as customer",
        ])
        .where("sales.id", "=", p.data.id)
        .executeTakeFirst();
      if (!sale) fail(404, "transaksi tidak ada");
      const items = await trx
        .selectFrom("sale_items")
        .innerJoin("products", "products.id", "sale_items.product_id")
        .innerJoin("product_units", "product_units.id", "sale_items.product_unit_id")
        .innerJoin("units", "units.id", "product_units.unit_id")
        .select([
          "products.name",
          "units.code as unit",
          "sale_items.qty",
          "sale_items.unit_price as unitPrice",
          "sale_items.discount",
          "sale_items.line_total as lineTotal",
        ])
        .where("sale_items.sale_id", "=", p.data.id)
        .execute();
      const payments = await trx
        .selectFrom("payments")
        .select(["amount", "method", "paid_at as paidAt"])
        .where("sale_id", "=", p.data.id)
        .where("voided_at", "is", null)
        .execute();
      return { ...sale, items, payments };
    });
  });

  app.get("/stock", async (req, reply) => {
    const q = (req.query as { warehouseId?: string } | undefined)?.warehouseId;
    if (q) {
      const okUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q);
      if (!okUuid) return reply.code(400).send({ error: "warehouseId tidak valid" });
    }
    return withTenant(req.user.tid, async (trx) => {
      const { rows } = q
        ? await sql<{ productId: string; sku: string; name: string; qtyBase: string; unit: string; minStock: string; bigUnits: { unit: string; conversion: string }[] }>`
            select p.id as "productId", p.sku, p.name, coalesce(sum(m.quantity_base), 0)::text as "qtyBase", u.code as unit,
              p.min_stock::text as "minStock",
              coalesce((select json_agg(json_build_object('unit', bu.code, 'conversion', pu.conversion::text) order by pu.conversion desc)
                        from product_units pu join units bu on bu.id = pu.unit_id
                        where pu.product_id = p.id and pu.conversion > 1), '[]'::json) as "bigUnits"
            from products p
            join units u on u.id = p.base_unit_id
            left join stock_movements m on m.product_id = p.id and m.warehouse_id = ${q}::uuid
            where p.is_active and p.track_stock
            group by p.id, u.code order by p.name`.execute(trx)
        : await sql<{ productId: string; sku: string; name: string; qtyBase: string; unit: string; minStock: string; bigUnits: { unit: string; conversion: string }[] }>`
            select p.id as "productId", p.sku, p.name, coalesce(sum(m.quantity_base), 0)::text as "qtyBase", u.code as unit,
              p.min_stock::text as "minStock",
              coalesce((select json_agg(json_build_object('unit', bu.code, 'conversion', pu.conversion::text) order by pu.conversion desc)
                        from product_units pu join units bu on bu.id = pu.unit_id
                        where pu.product_id = p.id and pu.conversion > 1), '[]'::json) as "bigUnits"
            from products p
            join units u on u.id = p.base_unit_id
            left join stock_movements m on m.product_id = p.id
            where p.is_active and p.track_stock
            group by p.id, u.code order by p.name`.execute(trx);
      return rows;
    });
  });
}
