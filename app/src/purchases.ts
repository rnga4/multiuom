import { lineTotal, toBaseQty } from "@multi-uom/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { requireAuth } from "./auth.js";
import { withTenant } from "./db.js";
import { calc, cents, fail, money } from "./sales.js";

const idParams = z.object({ id: z.string().uuid() });
const listQuery = z.object({
  q: z.string().trim().max(100).default(""),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
const supplierBody = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(30).optional(),
  address: z.string().trim().max(200).optional(),
});
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "tanggal harus YYYY-MM-DD");
const createBody = z.object({
  id: z.string().uuid(), // wajib dari klien: kirim ulang tidak dobel
  supplierId: z.string().uuid(),
  warehouseId: z.string().uuid().optional(),
  date: day.optional(),
  dueDate: day.optional(),
  note: z.string().trim().max(200).optional(),
  items: z
    .array(z.object({ productUnitId: z.string().uuid(), qty: z.number().positive().max(1e9), unitCost: z.number().min(0).max(1e12) }))
    .min(1)
    .max(100)
    .refine((items) => new Set(items.map((i) => i.productUnitId)).size === items.length, "item dobel, gabungkan qty"),
  payment: z.object({ amount: z.number().positive().max(1e12), method: z.enum(["cash", "transfer", "qris", "other"]) }).optional(),
});
const payBody = z.object({
  id: z.string().uuid(), // wajib dari klien: kirim ulang tidak dobel
  amount: z.number().positive().max(1e12),
  method: z.enum(["cash", "transfer", "qris", "other"]),
  note: z.string().trim().max(200).optional(),
});
const voidBody = z.object({ reason: z.string().trim().max(200).optional() });

const ownerOnly = (role: string) => role === "owner" || role === "admin";

export async function purchaseRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  // data harga beli dan hutang: hanya owner/admin (kasir dan gudang tidak boleh lihat harga pokok)
  const staffOnly = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!ownerOnly(req.user.role)) return reply.code(403).send({ error: "forbidden" });
  };

  app.get("/suppliers", { preHandler: staffOnly }, async (req, reply) => {
    const query = listQuery.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "input tidak valid" });
    const like = `%${query.data.q.replace(/[\\%_]/g, "\\$&")}%`;
    return withTenant(req.user.tid, (trx) =>
      trx
        .selectFrom("suppliers")
        .select(["id", "name", "phone", "address"])
        .where("is_active", "=", true)
        .where("name", "ilike", like)
        .orderBy("name")
        .limit(query.data.limit)
        .execute(),
    );
  });

  app.post("/suppliers", async (req, reply) => {
    if (!ownerOnly(req.user.role)) return reply.code(403).send({ error: "forbidden" });
    const parsed = supplierBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "input tidak valid" });
    const b = parsed.data;
    const row = await withTenant(req.user.tid, (trx) =>
      trx
        .insertInto("suppliers")
        .values({ tenant_id: req.user.tid, name: b.name, phone: b.phone ?? null, address: b.address ?? null })
        .returning("id")
        .executeTakeFirstOrThrow(),
    );
    return reply.code(201).send(row);
  });

  // Barang diterima langsung (status received) + stok masuk + harga pokok diperbarui.
  app.post("/purchases", async (req, reply) => {
    if (!ownerOnly(req.user.role)) return reply.code(403).send({ error: "forbidden" });
    const parsed = createBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues.map((i) => i.message).join(", ") });
    const b = parsed.data;
    const { tid: tenant_id, sub: userId } = req.user;

    const result = await withTenant(tenant_id, async (trx) => {
      // kiriman ulang dengan id sama antre di sini agar tidak balapan saat insert
      await sql`select pg_advisory_xact_lock(hashtextextended(${b.id}, 0))`.execute(trx);
      const existing = await trx.selectFrom("purchases").select(["id", "po_no", "total"]).where("id", "=", b.id).executeTakeFirst();
      if (existing) {
        const { rows } = await sql<{ paid: string }>`
          select coalesce(sum(amount), 0)::numeric(18,2)::text as paid from purchase_payments where purchase_id = ${b.id} and voided_at is null`.execute(trx);
        return { duplicate: true, id: existing.id, poNo: existing.po_no, total: existing.total, outstanding: money(cents(existing.total) - cents(rows[0]?.paid ?? "0")) };
      }

      const supplier = await trx.selectFrom("suppliers").select("id").where("id", "=", b.supplierId).executeTakeFirst();
      if (!supplier) fail(400, "supplier tidak ada");
      const warehouse = b.warehouseId
        ? await trx.selectFrom("warehouses").select("id").where("id", "=", b.warehouseId).where("is_active", "=", true).executeTakeFirst()
        : await trx.selectFrom("warehouses").select("id").where("is_default", "=", true).where("is_active", "=", true).executeTakeFirst();
      if (!warehouse) fail(400, b.warehouseId ? "gudang tidak aktif atau tidak ada" : "gudang default belum ada");

      const units = await trx
        .selectFrom("product_units")
        .innerJoin("products", "products.id", "product_units.product_id")
        .select(["product_units.id", "product_units.product_id", "product_units.conversion", "products.name"])
        .where("product_units.id", "in", b.items.map((i) => i.productUnitId))
        .execute();
      if (units.length !== b.items.length) fail(400, "satuan produk tidak ada");

      const lines = b.items.map((it) => {
        const u = units.find((x) => x.id === it.productUnitId);
        if (!u) fail(400, "satuan produk tidak ada");
        return {
          ...it,
          product_id: u.product_id,
          conversion: u.conversion,
          qtyBase: calc(() => toBaseQty(it.qty, u.conversion)),
          lineTotal: calc(() => lineTotal({ qty: it.qty, unitPrice: it.unitCost })),
        };
      });

      const total = lines.reduce((sum, l) => sum + cents(l.lineTotal), 0n);
      const tendered = b.payment ? cents(b.payment.amount) : 0n;
      if (tendered > total) fail(400, "pembayaran melebihi total");

      const poNo = `PO-${new Date().toLocaleDateString("sv-SE").replaceAll("-", "")}-${b.id.replaceAll("-", "").slice(-8).toUpperCase()}`;
      await trx
        .insertInto("purchases")
        .values({
          id: b.id,
          tenant_id,
          po_no: poNo,
          supplier_id: b.supplierId,
          warehouse_id: warehouse.id,
          status: "received",
          order_date: b.date,
          received_at: new Date(),
          due_date: b.dueDate ?? null,
          total: money(total),
          note: b.note ?? null,
          created_by: userId,
        })
        .execute();

      await trx
        .insertInto("purchase_items")
        .values(
          lines.map((l) => ({
            tenant_id,
            purchase_id: b.id,
            product_id: l.product_id,
            product_unit_id: l.productUnitId,
            qty: l.qty,
            qty_base: l.qtyBase,
            unit_cost: l.unitCost,
            line_total: l.lineTotal,
          })),
        )
        .execute();

      // kunci produk urut supaya tidak balapan dengan penjualan
      const productIds = [...new Set(lines.map((l) => l.product_id))].sort();
      await trx.selectFrom("products").select("id").where("id", "in", productIds).orderBy("id").forNoKeyUpdate().execute();

      await trx
        .insertInto("stock_movements")
        .values(
          lines.map((l) => ({
            tenant_id,
            warehouse_id: warehouse.id,
            product_id: l.product_id,
            quantity_base: l.qtyBase,
            movement_type: "purchase_in" as const,
            ref_type: "purchase",
            ref_id: b.id,
            // harga pokok per satuan dasar (mis. per kg), bukan per unit beli
            unit_cost: sql<string>`round(${l.unitCost.toFixed(2)}::numeric / ${l.conversion}::numeric, 4)`,
            created_by: userId,
            note: `beli ${poNo}`,
          })),
        )
        .execute();

      // harga pokok produk = harga beli terakhir per satuan dasar
      for (const l of lines) {
        await trx
          .updateTable("products")
          .set({ cost_price: sql<number>`round(${l.unitCost.toFixed(2)}::numeric / ${l.conversion}::numeric, 4)` })
          .where("id", "=", l.product_id)
          .execute();
      }

      if (tendered > 0n && b.payment) {
        await trx
          .insertInto("purchase_payments")
          .values({ tenant_id, purchase_id: b.id, amount: money(tendered), method: b.payment.method, note: "bayar saat terima" })
          .execute();
      }

      await trx
        .insertInto("audit_logs")
        .values({
          tenant_id,
          user_id: userId,
          action: "purchase.create",
          entity: "purchases",
          entity_id: b.id,
          new_data: JSON.stringify({ total: money(total), supplierId: b.supplierId }),
        })
        .execute();

      return { duplicate: false, id: b.id, poNo, total: money(total), outstanding: money(total - tendered) };
    });

    return reply.code(result.duplicate ? 200 : 201).send(result);
  });

  app.get("/purchases", { preHandler: staffOnly }, async (req, reply) => {
    const query = listQuery.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "input tidak valid" });
    const { q, limit } = query.data;
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    return withTenant(req.user.tid, async (trx) => {
      const { rows } = await sql`
        select pu.id, pu.po_no as "poNo", pu.order_date::text as "orderDate", pu.due_date::text as "dueDate",
               pu.total::text, coalesce(p.paid, 0)::numeric(18,2)::text as paid,
               (pu.total - coalesce(p.paid, 0))::numeric(18,2)::text as outstanding,
               s.name as supplier, pu.note
        from purchases pu
        join suppliers s on s.id = pu.supplier_id
        left join (select purchase_id, sum(amount) as paid from purchase_payments where voided_at is null group by purchase_id) p on p.purchase_id = pu.id
        where pu.status = 'received' and (${q} = '' or pu.po_no ilike ${like} or s.name ilike ${like})
        order by pu.order_date desc, pu.created_at desc
        limit ${limit}`.execute(trx);
      return rows;
    });
  });

  app.get("/purchases/:id", { preHandler: staffOnly }, async (req, reply) => {
    const p = idParams.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "id tidak valid" });
    return withTenant(req.user.tid, async (trx) => {
      const header = await trx
        .selectFrom("purchases")
        .innerJoin("suppliers", "suppliers.id", "purchases.supplier_id")
        .select([
          "purchases.id",
          "purchases.po_no as poNo",
          "purchases.order_date as orderDate",
          "purchases.due_date as dueDate",
          "purchases.total",
          "purchases.status",
          "purchases.note",
          "suppliers.name as supplier",
        ])
        .where("purchases.id", "=", p.data.id)
        .executeTakeFirst();
      if (!header) fail(404, "pembelian tidak ada");
      const items = await trx
        .selectFrom("purchase_items")
        .innerJoin("products", "products.id", "purchase_items.product_id")
        .innerJoin("product_units", "product_units.id", "purchase_items.product_unit_id")
        .innerJoin("units", "units.id", "product_units.unit_id")
        .select([
          "products.name",
          "units.code as unit",
          "purchase_items.qty",
          "purchase_items.unit_cost as unitCost",
          "purchase_items.line_total as lineTotal",
        ])
        .where("purchase_items.purchase_id", "=", p.data.id)
        .execute();
      const payments = await trx
        .selectFrom("purchase_payments")
        .select(["amount", "method", "paid_at as paidAt", "note", "voided_at as voidedAt"])
        .where("purchase_id", "=", p.data.id)
        .execute();
      return { ...header, items, payments };
    });
  });

  app.post("/purchases/:id/payments", async (req, reply) => {
    if (req.user.role === "warehouse" || req.user.role === "cashier") return reply.code(403).send({ error: "forbidden" });
    const p = idParams.safeParse(req.params);
    const parsed = payBody.safeParse(req.body);
    if (!p.success || !parsed.success) return reply.code(400).send({ error: "input tidak valid" });
    const b = parsed.data;
    const purchaseId = p.data.id;
    const { tid: tenant_id } = req.user;

    const result = await withTenant(tenant_id, async (trx) => {
      const purchase = await trx
        .selectFrom("purchases")
        .select(["total", "status"])
        .where("id", "=", purchaseId)
        .forUpdate()
        .executeTakeFirst();
      if (!purchase) fail(404, "pembelian tidak ada");
      if (purchase.status !== "received") fail(409, "pembelian belum diterima");

      const dup = await trx.selectFrom("purchase_payments").select("id").where("id", "=", b.id).executeTakeFirst();
      if (dup) {
        const { rows } = await sql<{ paid: string }>`
          select coalesce(sum(amount), 0)::numeric(18,2)::text as paid from purchase_payments where purchase_id = ${purchaseId} and voided_at is null`.execute(trx);
        return { duplicate: true, id: dup.id, outstanding: money(cents(purchase.total) - cents(rows[0]?.paid ?? "0")) };
      }

      const { rows } = await sql<{ paid: string }>`
        select coalesce(sum(amount), 0)::numeric(18,2)::text as paid from purchase_payments where purchase_id = ${purchaseId} and voided_at is null`.execute(trx);
      const owed = cents(purchase.total) - cents(rows[0]?.paid ?? "0");
      const amount = cents(b.amount);
      if (owed <= 0n) fail(409, "hutang sudah lunas");
      if (amount > owed) fail(400, `maksimal bayar ${money(owed)}`);

      await trx
        .insertInto("purchase_payments")
        .values({ id: b.id, tenant_id, purchase_id: purchaseId, amount: money(amount), method: b.method, note: b.note ?? null })
        .execute();
      return { duplicate: false, id: b.id, outstanding: money(owed - amount) };
    });

    return reply.code(result.duplicate ? 200 : 201).send(result);
  });

  // Void pembelian: stok dikembalikan lewat movement kebalikan, pembayaran dicabut.
  // Harga pokok produk tidak dikembalikan ke harga beli sebelumnya; koreksi lewat pembelian baru.
  app.post("/purchases/:id/void", async (req, reply) => {
    if (!ownerOnly(req.user.role)) return reply.code(403).send({ error: "forbidden" });
    const p = idParams.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "id tidak valid" });
    const b = voidBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "input tidak valid" });
    const { tid: tenant_id, sub: userId } = req.user;
    const { id } = p.data;

    await withTenant(tenant_id, async (trx) => {
      const purchase = await trx.selectFrom("purchases").select("status").where("id", "=", id).forUpdate().executeTakeFirst();
      if (!purchase) fail(404, "pembelian tidak ada");
      if (purchase.status !== "received") fail(409, "pembelian sudah dibatalkan");

      // kunci produk (urut id, sama seperti penjualan) lalu pastikan stok cukup untuk ditarik kembali
      const { rows: back } = await sql<{ product_id: string; warehouse_id: string; qty: string }>`
        select product_id, warehouse_id, sum(quantity_base)::text as qty from stock_movements
        where ref_type = 'purchase' and ref_id = ${id} and movement_type = 'purchase_in'
        group by product_id, warehouse_id order by product_id`.execute(trx);
      if (back.length > 0) {
        const productIds = [...new Set(back.map((row) => row.product_id))].sort();
        await trx.selectFrom("products").select("id").where("id", "in", productIds).orderBy("id").forNoKeyUpdate().execute();
        const needed = back.map((row) => sql`(${row.product_id}::uuid, ${row.warehouse_id}::uuid, ${row.qty}::numeric)`);
        const { rows: checks } = await sql<{ ok: boolean }>`
          with purchased(product_id, warehouse_id, qty) as (values ${sql.join(needed, sql`,`)})
          select coalesce(balance.qty_base, 0) >= purchased.qty as ok
          from purchased
          left join stock_balances balance
            on balance.product_id = purchased.product_id and balance.warehouse_id = purchased.warehouse_id
        `.execute(trx);
        if (checks.some((check) => !check.ok)) fail(409, "stok sudah terpakai, pembelian tidak bisa dibatalkan");
      }

      await trx.updateTable("purchases").set({ status: "cancelled" }).where("id", "=", id).execute();
      await trx
        .updateTable("purchase_payments")
        .set({ voided_at: new Date() })
        .where("purchase_id", "=", id)
        .where("voided_at", "is", null)
        .execute();
      // riwayat stok tidak dihapus: tulis kebalikannya
      await sql`
        insert into stock_movements (tenant_id, warehouse_id, product_id, quantity_base, movement_type, ref_type, ref_id, unit_cost, created_by)
        select tenant_id, warehouse_id, product_id, -quantity_base, 'void_reversal', ref_type, ref_id, unit_cost, ${userId}
        from stock_movements where ref_type = 'purchase' and ref_id = ${id} and movement_type = 'purchase_in'`.execute(trx);
      await trx
        .insertInto("audit_logs")
        .values({
          tenant_id,
          user_id: userId,
          action: "purchase.void",
          entity: "purchases",
          entity_id: id,
          new_data: b.data.reason ? JSON.stringify({ reason: b.data.reason }) : null,
        })
        .execute();
    });
    return { ok: true };
  });

  app.get("/payables", { preHandler: staffOnly }, async (req, reply) => {
    const query = z.object({
      limit: z.coerce.number().int().min(1).max(100).default(50),
      offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
    }).safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "pagination hutang tidak valid" });
    return withTenant(req.user.tid, async (trx) => {
      const { rows } = await sql<{
        total: string;
        totalOutstanding: string;
        items: { purchaseId: string; poNo: string; supplier: string; total: string; paid: string; outstanding: string; dueDate: string | null }[];
      }>`
        with payables as materialized (
          select v.purchase_id, v.po_no, s.name as supplier, v.total, v.paid,
                 v.outstanding, v.due_date, v.order_date
          from v_payables v
          join suppliers s on s.id = v.supplier_id
        ), page as (
          select * from payables
          order by due_date nulls last, order_date, purchase_id
          limit ${query.data.limit} offset ${query.data.offset}
        )
        select
          (select count(*)::text from payables) as total,
          (select coalesce(sum(outstanding), 0)::text from payables) as "totalOutstanding",
          coalesce((select json_agg(json_build_object(
            'purchaseId', purchase_id, 'poNo', po_no, 'supplier', supplier,
            'total', total::text, 'paid', paid::text, 'outstanding', outstanding::text,
            'dueDate', due_date::text
          ) order by due_date nulls last, order_date, purchase_id) from page), '[]'::json) as items
      `.execute(trx);
      return rows[0] ?? { total: "0", totalOutstanding: "0", items: [] };
    });
  });
}
