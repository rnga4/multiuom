import { toBaseQty } from "@multi-uom/shared";
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { requireAuth } from "./auth.js";
import { withTenant } from "./db.js";
import { calc, fail } from "./sales.js";

const createWarehouseSchema = z.object({
  code: z.string().trim().min(2, "kode minimal 2 karakter").max(24).transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2, "nama gudang wajib diisi").max(100),
  address: z.string().trim().max(250).optional().nullable(),
  isDefault: z.boolean().optional().default(false),
});

const transferSchema = z
  .object({
    fromWarehouseId: z.string().uuid(),
    toWarehouseId: z.string().uuid(),
    productUnitId: z.string().uuid(),
    qty: z.number().min(0.0001, "qty harus lebih dari 0").max(1e9),
    note: z.string().trim().max(200).optional(),
  })
  .refine((b) => b.fromWarehouseId !== b.toWarehouseId, "gudang asal dan tujuan tidak boleh sama");

const updateWarehouseSchema = z.object({
  name: z.string().trim().min(2, "nama gudang wajib diisi").max(100).optional(),
  address: z.string().trim().max(250).optional().nullable(),
  isActive: z.boolean().optional(),
});

export async function warehouseRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  app.get("/warehouses", async (req) => {
    const rows = await withTenant(req.user.tid, async (trx) =>
      trx
        .selectFrom("warehouses")
        .select(["id", "code", "name", "address", "is_default as isDefault", "is_active as isActive"])
        .orderBy("is_default", "desc")
        .orderBy("code", "asc")
        .execute(),
    );
    return rows;
  });

  app.post("/warehouses", async (req, reply) => {
    if (req.user.role !== "owner" && req.user.role !== "admin") {
      return reply.code(403).send({ error: "forbidden" });
    }
    const parsed = createWarehouseSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues.map((i) => i.message).join(", ") });
    }
    const { code, name, address, isDefault } = parsed.data;
    const { tid: tenant_id, sub: userId } = req.user;

    const created = await withTenant(tenant_id, async (trx) => {
      const existing = await trx.selectFrom("warehouses").select("id").where("code", "=", code).executeTakeFirst();
      if (existing) fail(409, "kode gudang sudah dipakai");

      if (isDefault) {
        await trx.updateTable("warehouses").set({ is_default: false }).where("is_default", "=", true).execute();
      }

      const row = await trx
        .insertInto("warehouses")
        .values({
          tenant_id,
          code,
          name,
          address: address && address.length > 0 ? address : null,
          is_default: isDefault,
          is_active: true,
        })
        .returning(["id", "code", "name", "address", "is_default as isDefault", "is_active as isActive"])
        .executeTakeFirstOrThrow();

      await trx
        .insertInto("audit_logs")
        .values({ tenant_id, user_id: userId, action: "warehouse.create", entity: "warehouses", entity_id: row.id })
        .execute();

      return row;
    });

    return reply.code(201).send(created);
  });

  app.patch("/warehouses/:id", async (req, reply) => {
    if (req.user.role !== "owner" && req.user.role !== "admin") {
      return reply.code(403).send({ error: "forbidden" });
    }
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "id gudang tidak valid" });
    const parsed = updateWarehouseSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues.map((i) => i.message).join(", ") });
    }
    const { name, address, isActive } = parsed.data;
    const { tid: tenant_id, sub: userId } = req.user;

    const updated = await withTenant(tenant_id, async (trx) => {
      const current = await trx
        .selectFrom("warehouses")
        .select(["id", "name", "address", "is_default as isDefault", "is_active as isActive"])
        .where("id", "=", id.data)
        .executeTakeFirst();
      if (!current) fail(404, "gudang tidak ditemukan");
      if (isActive === false && current.isDefault) {
        fail(400, "gudang default tidak boleh dinonaktifkan");
      }

      const patch: { name?: string; address?: string | null; is_active?: boolean } = {};
      if (name !== undefined) patch.name = name;
      if (address !== undefined) patch.address = address && address.length > 0 ? address : null;
      if (isActive !== undefined) patch.is_active = isActive;

      const row = await trx
        .updateTable("warehouses")
        .set(patch)
        .where("id", "=", id.data)
        .returning(["id", "code", "name", "address", "is_default as isDefault", "is_active as isActive"])
        .executeTakeFirstOrThrow();

      await trx
        .insertInto("audit_logs")
        .values({ tenant_id, user_id: userId, action: "warehouse.update", entity: "warehouses", entity_id: row.id })
        .execute();

      return row;
    });

    return updated;
  });

  app.patch("/warehouses/:id/default", async (req, reply) => {
    if (req.user.role !== "owner" && req.user.role !== "admin") {
      return reply.code(403).send({ error: "forbidden" });
    }
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "id gudang tidak valid" });

    const { tid: tenant_id, sub: userId } = req.user;
    const updated = await withTenant(tenant_id, async (trx) => {
      const target = await trx
        .selectFrom("warehouses")
        .select(["id", "is_active"])
        .where("id", "=", id.data)
        .executeTakeFirst();
      if (!target) fail(404, "gudang tidak ditemukan");
      if (!target.is_active) fail(400, "gudang tidak aktif");

      await trx.updateTable("warehouses").set({ is_default: false }).where("is_default", "=", true).execute();
      const row = await trx
        .updateTable("warehouses")
        .set({ is_default: true })
        .where("id", "=", id.data)
        .returning(["id", "code", "name", "address", "is_default as isDefault", "is_active as isActive"])
        .executeTakeFirstOrThrow();

      await trx
        .insertInto("audit_logs")
        .values({ tenant_id, user_id: userId, action: "warehouse.set_default", entity: "warehouses", entity_id: row.id })
        .execute();

      return row;
    });

    return updated;
  });

  app.post("/stock/transfers", async (req, reply) => {
    if (req.user.role === "cashier") return reply.code(403).send({ error: "forbidden" });
    const parsed = transferSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues.map((i) => i.message).join(", ") });
    }
    const { fromWarehouseId, toWarehouseId, productUnitId, qty, note } = parsed.data;
    const { tid: tenant_id, sub: userId } = req.user;

    const result = await withTenant(tenant_id, async (trx) => {
      const [fromWh, toWh] = await Promise.all([
        trx.selectFrom("warehouses").select(["id", "code", "is_active"]).where("id", "=", fromWarehouseId).executeTakeFirst(),
        trx.selectFrom("warehouses").select(["id", "code", "is_active"]).where("id", "=", toWarehouseId).executeTakeFirst(),
      ]);
      if (!fromWh || !toWh) fail(404, "gudang asal atau tujuan tidak ditemukan");
      if (!fromWh.is_active || !toWh.is_active) fail(400, "gudang tidak aktif");

      const unit = await trx
        .selectFrom("product_units")
        .innerJoin("products", "products.id", "product_units.product_id")
        .select(["product_units.product_id", "product_units.conversion", "products.cost_price", "products.track_stock"])
        .where("product_units.id", "=", productUnitId)
        .executeTakeFirst();
      if (!unit) fail(404, "satuan produk tidak ada");
      if (!unit.track_stock) fail(400, "produk ini tidak pakai stok");

      const base = calc(() => toBaseQty(qty, unit.conversion));
      const outQty = `-${base}`;
      const transferRefId = crypto.randomUUID();

      await trx.selectFrom("products").select("id").where("id", "=", unit.product_id).forNoKeyUpdate().execute();

      const { rows } = await sql<{ ok: boolean; fromAfter: string; toAfter: string }>`
        with cur as (
          select
            coalesce(sum(case when warehouse_id = ${fromWarehouseId} then quantity_base else 0 end), 0) as f_qty,
            coalesce(sum(case when warehouse_id = ${toWarehouseId} then quantity_base else 0 end), 0) as t_qty
          from stock_movements
          where product_id = ${unit.product_id}
        )
        select
          (f_qty - ${base}::numeric >= 0) as ok,
          (f_qty - ${base}::numeric)::text as "fromAfter",
          (t_qty + ${base}::numeric)::text as "toAfter"
        from cur`.execute(trx);

      if (!rows[0]?.ok) fail(409, "stok gudang asal tidak mencukupi");

      const labelNote = note && note.length > 0 ? note : `Transfer ${fromWh.code} -> ${toWh.code}`;

      await trx
        .insertInto("stock_movements")
        .values([
          {
            tenant_id,
            warehouse_id: fromWarehouseId,
            product_id: unit.product_id,
            quantity_base: outQty,
            movement_type: "transfer_out",
            ref_type: "stock_transfer",
            ref_id: transferRefId,
            unit_cost: unit.cost_price,
            created_by: userId,
            note: labelNote,
          },
          {
            tenant_id,
            warehouse_id: toWarehouseId,
            product_id: unit.product_id,
            quantity_base: base,
            movement_type: "transfer_in",
            ref_type: "stock_transfer",
            ref_id: transferRefId,
            unit_cost: unit.cost_price,
            created_by: userId,
            note: labelNote,
          },
        ])
        .execute();

      await trx
        .insertInto("audit_logs")
        .values({ tenant_id, user_id: userId, action: "stock.transfer", entity: "stock_movements", entity_id: transferRefId })
        .execute();

      return {
        transferId: transferRefId,
        qtyBase: base,
        fromAfter: rows[0].fromAfter,
        toAfter: rows[0].toAfter,
      };
    });

    return reply.code(201).send(result);
  });
}
