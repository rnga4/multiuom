import { toBaseQty } from "@multi-uom/shared";
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { requireAuth } from "./auth.js";
import { withTenant } from "./db.js";
import { calc, fail } from "./sales.js";

const body = z
  .object({
    productUnitId: z.string().uuid(),
    qty: z.number().min(-1e9).max(1e9).refine((n) => Math.abs(n) >= 0.0001, "qty tidak boleh 0"),
    type: z.enum(["opening", "adjustment"]),
    warehouseId: z.string().uuid().optional(),
    note: z.string().trim().min(3, "catatan wajib diisi").max(200),
  })
  .refine((b) => b.type !== "opening" || b.qty > 0, "stok awal harus positif");
const locationParams = z.object({ warehouseId: z.string().uuid(), productId: z.string().uuid() });
const locationBody = z.object({ location: z.string().trim().max(120).nullable() });

export async function inventoryRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  app.post("/stock/adjustments", async (req, reply) => {
    if (req.user.role === "cashier") return reply.code(403).send({ error: "forbidden" });
    const parsed = body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues.map((i) => i.message).join(", ") });
    const { productUnitId, qty, type, note, warehouseId } = parsed.data;
    const { tid: tenant_id, sub: userId } = req.user;

    const result = await withTenant(tenant_id, async (trx) => {
      const unit = await trx
        .selectFrom("product_units")
        .innerJoin("products", "products.id", "product_units.product_id")
        .select(["product_units.product_id", "product_units.conversion", "products.cost_price", "products.track_stock"])
        .where("product_units.id", "=", productUnitId)
        .executeTakeFirst();
      if (!unit) fail(404, "satuan produk tidak ada");
      if (!unit.track_stock) fail(400, "produk ini tidak pakai stok");

      const warehouse = warehouseId
        ? await trx.selectFrom("warehouses").select("id").where("id", "=", warehouseId).where("is_active", "=", true).executeTakeFirst()
        : await trx.selectFrom("warehouses").select("id").where("is_default", "=", true).executeTakeFirst();
      if (!warehouse) fail(400, warehouseId ? "gudang tidak aktif atau tidak ada" : "gudang default belum ada");

      const base = calc(() => toBaseQty(Math.abs(qty), unit.conversion));
      const signed = qty < 0 ? `-${base}` : base;

      // kunci produk yang sama dengan penjualan, supaya stok tidak balapan
      await trx.selectFrom("products").select("id").where("id", "=", unit.product_id).forNoKeyUpdate().execute();
      const { rows } = await sql<{ ok: boolean; after: string }>`
        select coalesce(balance.qty_base, 0) + ${signed}::numeric >= 0 as ok,
               (coalesce(balance.qty_base, 0) + ${signed}::numeric)::text as after
        from (select 1) seed
        left join stock_balances balance
          on balance.product_id = ${unit.product_id} and balance.warehouse_id = ${warehouse.id}`.execute(trx);
      if (!rows[0]?.ok) fail(409, "stok tidak boleh minus");

      const movement = await trx
        .insertInto("stock_movements")
        .values({
          tenant_id,
          warehouse_id: warehouse.id,
          product_id: unit.product_id,
          quantity_base: signed,
          movement_type: type,
          ref_type: null,
          ref_id: null,
          unit_cost: unit.cost_price,
          created_by: userId,
          note,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await trx
        .insertInto("audit_logs")
        .values({ tenant_id, user_id: userId, action: `stock.${type}`, entity: "stock_movements", entity_id: movement.id })
        .execute();
      return { id: movement.id, qtyBase: signed, stockAfter: rows[0].after };
    });
    return reply.code(201).send(result);
  });

  app.get("/stock/movements", async (req, reply) => {
    const q = (req.query ?? {}) as {
      productId?: string;
      warehouseId?: string;
      type?: string;
      limit?: string;
      offset?: string;
    };
    const limit = Math.min(Math.max(Number(q.limit) || 100, 1), 300);
    const offset = Math.min(Math.max(Math.floor(Number(q.offset) || 0), 0), 2147483647);

    let productId: string | undefined;
    if (q.productId) {
      const parsed = z.string().uuid().safeParse(q.productId);
      if (!parsed.success) return reply.code(400).send({ error: "productId tidak valid" });
      productId = parsed.data;
    }

    let warehouseId: string | undefined;
    if (q.warehouseId) {
      const parsed = z.string().uuid().safeParse(q.warehouseId);
      if (!parsed.success) return reply.code(400).send({ error: "warehouseId tidak valid" });
      warehouseId = parsed.data;
    }

    const movementSchema = z.enum([
      "opening",
      "purchase_in",
      "sale_out",
      "return_in",
      "return_out",
      "transfer_in",
      "transfer_out",
      "adjustment",
      "opname",
      "void_reversal",
    ]);
    const parsedType = q.type ? movementSchema.safeParse(q.type) : null;
    const movementType = parsedType?.success ? parsedType.data : undefined;

    type MovementRow = {
      id: string;
      productId: string;
      sku: string;
      productName: string;
      baseUnit: string;
      warehouseId: string;
      warehouseCode: string;
      warehouseName: string;
      qtyBase: string;
      movementType: string;
      refType: string | null;
      refId: string | null;
      note: string | null;
      occurredAt: Date | string;
    };

    const rows = await withTenant(req.user.tid, async (trx) => {
      const prodFilter = productId ? sql`and sm.product_id = ${productId}::uuid` : sql``;
      const whFilter = warehouseId ? sql`and sm.warehouse_id = ${warehouseId}::uuid` : sql``;
      const typeFilter = movementType ? sql`and sm.movement_type = ${movementType}` : sql``;

      const res = await sql<MovementRow>`
        select
          sm.id,
          sm.product_id as "productId",
          p.sku,
          p.name as "productName",
          u.code as "baseUnit",
          sm.warehouse_id as "warehouseId",
          w.code as "warehouseCode",
          w.name as "warehouseName",
          sm.quantity_base::text as "qtyBase",
          sm.movement_type as "movementType",
          sm.ref_type as "refType",
          sm.ref_id as "refId",
          sm.note,
          sm.occurred_at as "occurredAt"
        from stock_movements sm
        join products p on p.id = sm.product_id
        join units u on u.id = p.base_unit_id
        join warehouses w on w.id = sm.warehouse_id
        where true
          ${prodFilter}
          ${whFilter}
          ${typeFilter}
        order by sm.occurred_at desc, sm.id desc
        limit ${limit}
        offset ${offset}
      `.execute(trx);
      return res.rows;
    });

    return rows;
  });

  app.get("/stock/locations", async (req, reply) => {
    const query = z.object({ warehouseId: z.string().uuid().optional(), productIds: z.string().optional() }).safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "filter lokasi tidak valid" });
    let productIds: string[] | undefined;
    if (query.data.productIds !== undefined) {
      const requested = query.data.productIds.split(",");
      const parsedIds = z.array(z.string().uuid()).max(200).safeParse(requested);
      if (!parsedIds.success) return reply.code(400).send({ error: "productIds tidak valid (maksimal 200 produk)" });
      productIds = [...new Set(parsedIds.data)];
    }
    return withTenant(req.user.tid, async (trx) => {
      let select = trx
        .selectFrom("product_warehouse_locations as locations")
        .innerJoin("products", "products.id", "locations.product_id")
        .innerJoin("warehouses", "warehouses.id", "locations.warehouse_id")
        .select([
          "locations.product_id as productId",
          "locations.warehouse_id as warehouseId",
          "products.sku",
          "products.name as productName",
          "warehouses.code as warehouseCode",
          "warehouses.name as warehouseName",
          "locations.location",
        ])
        .orderBy("products.name")
        .orderBy("warehouses.code");
      if (query.data.warehouseId) select = select.where("locations.warehouse_id", "=", query.data.warehouseId);
      if (productIds) select = select.where("locations.product_id", "in", productIds);
      return select.execute();
    });
  });

  app.put("/stock/locations/:warehouseId/:productId", async (req, reply) => {
    if (req.user.role === "cashier") return reply.code(403).send({ error: "forbidden" });
    const params = locationParams.safeParse(req.params);
    const parsed = locationBody.safeParse(req.body);
    if (!params.success || !parsed.success) return reply.code(400).send({ error: "input tidak valid" });
    const { warehouseId, productId } = params.data;
    const location = parsed.data.location || null;
    const tenant_id = req.user.tid;
    const userId = req.user.sub;

    const result = await withTenant(tenant_id, async (trx) => {
      const warehouse = await trx.selectFrom("warehouses").select("id").where("id", "=", warehouseId).where("is_active", "=", true).executeTakeFirst();
      if (!warehouse) fail(404, "gudang aktif tidak ditemukan");
      const product = await trx.selectFrom("products").select(["id", "track_stock"]).where("id", "=", productId).executeTakeFirst();
      if (!product) fail(404, "produk tidak ditemukan");
      if (!product.track_stock) fail(400, "produk ini tidak memakai stok");

      if (!location) {
        const deleted = await trx
          .deleteFrom("product_warehouse_locations")
          .where("warehouse_id", "=", warehouseId)
          .where("product_id", "=", productId)
          .returning("id")
          .executeTakeFirst();
        if (deleted) {
          await trx.insertInto("audit_logs").values({ tenant_id, user_id: userId, action: "stock.location.clear", entity: "product_warehouse_locations", entity_id: deleted.id }).execute();
        }
        return null;
      }

      await trx
        .insertInto("product_warehouse_locations")
        .values({ tenant_id, warehouse_id: warehouseId, product_id: productId, location })
        .onConflict((conflict) => conflict.columns(["tenant_id", "product_id", "warehouse_id"]).doUpdateSet({ location }))
        .execute();
      const row = await trx
        .selectFrom("product_warehouse_locations as locations")
        .innerJoin("products", "products.id", "locations.product_id")
        .innerJoin("warehouses", "warehouses.id", "locations.warehouse_id")
        .select([
          "locations.product_id as productId",
          "locations.warehouse_id as warehouseId",
          "products.sku",
          "products.name as productName",
          "warehouses.code as warehouseCode",
          "warehouses.name as warehouseName",
          "locations.location",
        ])
        .where("locations.product_id", "=", productId)
        .where("locations.warehouse_id", "=", warehouseId)
        .executeTakeFirstOrThrow();
      await trx.insertInto("audit_logs").values({ tenant_id, user_id: userId, action: "stock.location.set", entity: "product_warehouse_locations", entity_id: productId }).execute();
      return row;
    });

    return reply.send(result ?? { deleted: true, productId, warehouseId });
  });
}
