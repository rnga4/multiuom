import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { requireAuth } from "./auth.js";
import { withTenant } from "./db.js";

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
  sort: z.enum(["name", "popular"]).default("name"),
});

const code = z.string().trim().min(1).max(20);
const money = z.number().min(0).max(1e12);

const idParams = z.object({ id: z.string().uuid() });
const productPatchBody = z.object({
  sku: z.string().trim().min(1).max(60).optional(),
  name: z.string().trim().min(1).max(160).optional(),
  minStock: z.number().min(0).max(1e9).optional(),
  isActive: z.boolean().optional(),
});
const priceBody = z.object({
  prices: z
    .array(
      z.object({
        productUnitId: z.string().uuid(),
        tier: code,
        minQty: z.number().positive().max(1e9).default(1),
        price: money,
      }),
    )
    .min(1)
    .max(100),
});

const createBody = z
  .object({
    sku: z.string().trim().min(1).max(50),
    name: z.string().trim().min(1).max(200),
    baseUnit: code,
    minStock: z.number().min(0).default(0),
    costPrice: money.default(0),
    units: z
      .array(
        z.object({
          unit: code,
          conversion: z.number().positive().max(1e9),
          barcode: z.string().trim().max(64).optional(),
          isDefaultSale: z.boolean().default(false),
          isDefaultPurchase: z.boolean().default(false),
          prices: z.array(z.object({ tier: code, minQty: z.number().positive().default(1), price: money })).default([]),
        }),
      )
      .min(1)
      .max(20),
  })
  .refine((b) => b.units.some((u) => u.unit === b.baseUnit && u.conversion === 1), "satuan dasar wajib ada, conversion 1")
  .refine((b) => new Set(b.units.map((u) => u.unit)).size === b.units.length, "satuan dobel")
  .refine((b) => b.units.filter((u) => u.isDefaultSale).length <= 1, "default jual maksimal satu")
  .refine((b) => b.units.filter((u) => u.isDefaultPurchase).length <= 1, "default beli maksimal satu");

function fail400(message: string): never {
  throw Object.assign(new Error(message), { statusCode: 400 });
}

export async function productRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  app.get("/units", async (req) =>
    withTenant(req.user.tid, (trx) =>
      trx
        .selectFrom("units")
        .select(["id", "code", "name"])
        .orderBy("code")
        .execute(),
    ),
  );

  app.get("/price-tiers", async (req) =>
    withTenant(req.user.tid, (trx) =>
      trx
        .selectFrom("price_tiers")
        .select(["code", "name", "is_default as isDefault"])
        .orderBy("code")
        .execute(),
    ),
  );

  app.get("/products", async (req, reply) => {
    const query = listQuery.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "input tidak valid" });
    const { q, limit, offset, sort } = query.data;
    const canSeeCost = req.user.role === "owner" || req.user.role === "admin";

    return withTenant(req.user.tid, async (trx) => {
      // terlaris = paling sering muncul di nota selesai 30 hari terakhir
      const popularity = sql<number>`coalesce((
        select count(distinct si.sale_id) from sale_items si
        join sales s on s.id = si.sale_id
        where si.product_id = products.id and s.status = 'completed' and s.sold_at >= now() - interval '30 days'
      ), 0)`;
      let select = trx
        .selectFrom("products")
        .innerJoin("units", "units.id", "products.base_unit_id")
        .select(["products.id", "products.sku", "products.name", "products.cost_price", "units.code as baseUnit"])
        .where("products.is_active", "=", true)
        .$call((qb) =>
          sort === "popular" ? qb.orderBy(popularity, (ob) => ob.desc()).orderBy("products.name") : qb.orderBy("products.name"),
        )
        .limit(limit)
        .offset(offset);

      if (q) {
        const like = `%${q.replace(/[\%_]/g, "\$&")}%`;
        select = select.where((eb) =>
          eb.or([
            eb("products.name", "ilike", like),
            eb("products.sku", "ilike", like),
            eb.exists(
              eb
                .selectFrom("product_units")
                .select("product_units.id")
                .whereRef("product_units.product_id", "=", "products.id")
                .where("product_units.barcode", "ilike", like),
            ),
          ]),
        );
      }

      const products = await select.execute();
      if (products.length === 0) return [];

      const units = await trx
        .selectFrom("product_units")
        .innerJoin("units", "units.id", "product_units.unit_id")
        .select([
          "product_units.id",
          "product_units.product_id",
          "units.code as unit",
          "product_units.conversion",
          "product_units.barcode",
          "product_units.is_default_sale as isDefaultSale",
        ])
        .where("product_units.product_id", "in", products.map((p) => p.id))
        .orderBy("product_units.conversion")
        .execute();

      const prices = units.length
        ? await trx
            .selectFrom("product_prices")
            .innerJoin("price_tiers", "price_tiers.id", "product_prices.price_tier_id")
            .select(["product_prices.product_unit_id", "price_tiers.code as tier", "product_prices.min_qty", "product_prices.price"])
            .where("product_prices.product_unit_id", "in", units.map((u) => u.id))
            .orderBy("price_tiers.code")
            .orderBy("product_prices.min_qty")
            .execute()
        : [];

      return products.map(({ cost_price, ...p }) => ({
        ...p,
        ...(canSeeCost && { costPrice: cost_price }),
        units: units
          .filter((u) => u.product_id === p.id)
          .map(({ product_id: _, ...u }) => ({
            ...u,
            prices: prices
              .filter((pr) => pr.product_unit_id === u.id)
              .map((pr) => ({ tier: pr.tier, minQty: pr.min_qty, price: pr.price })),
          })),
      }));
    });
  });

  app.post("/products", async (req, reply) => {
    if (req.user.role !== "owner" && req.user.role !== "admin") return reply.code(403).send({ error: "forbidden" });
    const body = createBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues.map((i) => i.message).join(", ") });
    const b = body.data;
    const tenant_id = req.user.tid;

    try {
      const id = await withTenant(tenant_id, async (trx) => {
        const unitIds = new Map((await trx.selectFrom("units").select(["code", "id"]).execute()).map((r) => [r.code, r.id]));
        const tierIds = new Map((await trx.selectFrom("price_tiers").select(["code", "id"]).execute()).map((r) => [r.code, r.id]));
        const unitId = (c: string) => unitIds.get(c) ?? fail400(`satuan ${c} tidak ada`);
        const tierId = (c: string) => tierIds.get(c) ?? fail400(`tingkat harga ${c} tidak ada`);

        const product = await trx
          .insertInto("products")
          .values({
            tenant_id,
            sku: b.sku,
            name: b.name,
            base_unit_id: unitId(b.baseUnit),
            min_stock: b.minStock,
            cost_price: b.costPrice,
          })
          .returning("id")
          .executeTakeFirstOrThrow();

        for (const u of b.units) {
          const pu = await trx
            .insertInto("product_units")
            .values({
              tenant_id,
              product_id: product.id,
              unit_id: unitId(u.unit),
              conversion: u.conversion,
              barcode: u.barcode || null,
              is_default_sale: u.isDefaultSale,
              is_default_purchase: u.isDefaultPurchase,
            })
            .returning("id")
            .executeTakeFirstOrThrow();

          if (u.prices.length) {
            await trx
              .insertInto("product_prices")
              .values(u.prices.map((p) => ({ tenant_id, product_unit_id: pu.id, price_tier_id: tierId(p.tier), min_qty: p.minQty, price: p.price })))
              .execute();
          }
        }
        return product.id;
      });
      return reply.code(201).send({ id });
    } catch (err) {
      if (err instanceof Error && "code" in err && err.code === "23505") {
        return reply.code(409).send({ error: "SKU, barcode, atau harga sudah dipakai" });
      }
      throw err;
    }
  });

  app.patch("/products/:id", async (req, reply) => {
    if (req.user.role !== "owner" && req.user.role !== "admin") return reply.code(403).send({ error: "forbidden" });
    const params = idParams.safeParse(req.params);
    const body = productPatchBody.safeParse(req.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: "input tidak valid" });
    const b = body.data;
    const productId = params.data.id;

    const values: Record<string, unknown> = {};
    if (b.sku !== undefined) values.sku = b.sku;
    if (b.name !== undefined) values.name = b.name;
    if (b.minStock !== undefined) values.min_stock = b.minStock;
    if (b.isActive !== undefined) values.is_active = b.isActive;
    if (Object.keys(values).length === 0) return reply.code(400).send({ error: "tidak ada perubahan" });

    try {
      const updated = await withTenant(req.user.tid, async (trx) => {
        const existing = await trx.selectFrom("products").select("id").where("id", "=", productId).executeTakeFirst();
        if (!existing) fail400("produk tidak ada");
        const row = await trx
          .updateTable("products")
          .set(values)
          .where("id", "=", productId)
          .returning(["id", "sku", "name", "min_stock as minStock", "is_active as isActive"])
          .executeTakeFirstOrThrow();
        await trx
          .insertInto("audit_logs")
          .values({ tenant_id: req.user.tid, user_id: req.user.sub, action: "product.update", entity: "products", entity_id: productId })
          .execute();
        return row;
      });
      return reply.send(updated);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === "23505") return reply.code(400).send({ error: "SKU sudah dipakai" });
      throw err;
    }
  });

  // ubah harga = keputusan uang, hanya owner/admin. Baris yang sudah ada di-update.
  app.patch("/products/:id/prices", async (req, reply) => {
    if (req.user.role !== "owner" && req.user.role !== "admin") return reply.code(403).send({ error: "forbidden" });
    const p = idParams.safeParse(req.params);
    const body = priceBody.safeParse(req.body);
    if (!p.success || !body.success) return reply.code(400).send({ error: "input tidak valid" });
    const tenant_id = req.user.tid;
    const productId = p.data.id;

    await withTenant(tenant_id, async (trx) => {
      const unitIds = new Set(
        (await trx.selectFrom("product_units").select("id").where("product_id", "=", productId).execute()).map((u) => u.id),
      );
      const tiers = new Map((await trx.selectFrom("price_tiers").select(["code", "id"]).execute()).map((t) => [t.code, t.id]));
      for (const price of body.data.prices) {
        if (!unitIds.has(price.productUnitId)) fail400("satuan bukan milik produk ini");
        const tierId = tiers.get(price.tier) ?? fail400(`tingkat harga ${price.tier} tidak ada`);
        await trx
          .insertInto("product_prices")
          .values({ tenant_id, product_unit_id: price.productUnitId, price_tier_id: tierId, min_qty: price.minQty, price: price.price })
          .onConflict((oc) => oc.columns(["tenant_id", "product_unit_id", "price_tier_id", "min_qty"]).doUpdateSet({ price: price.price }))
          .execute();
      }
      await trx
        .insertInto("audit_logs")
        .values({ tenant_id, user_id: req.user.sub, action: "price.update", entity: "products", entity_id: productId })
        .execute();
    });
    return { ok: true };
  });
}
