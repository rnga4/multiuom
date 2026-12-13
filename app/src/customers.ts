import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { requireAuth } from "./auth.js";
import { withTenant } from "./db.js";
import { cents, fail, money } from "./sales.js";

const customerBody = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(30).optional(),
  tier: z.string().max(20).default("ECER"),
  creditLimit: z.number().min(0).max(1e12).default(0),
  paymentTermDays: z.number().int().min(0).max(365).default(0),
});
const listQuery = z.object({
  q: z.string().trim().max(100).default(""),
  status: z.enum(["active", "inactive", "all"]).default("active"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});
const paymentBody = z.object({
  id: z.string().uuid(), // wajib dari kasir: kirim ulang tidak dobel
  amount: z.number().positive().max(1e12),
  method: z.enum(["cash", "transfer", "qris", "other"]),
});
const params = z.object({ id: z.string().uuid() });
const customerPatchBody = customerBody.partial().extend({
  isActive: z.boolean().optional(),
});

export async function customerRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  app.get("/customers", async (req, reply) => {
    const query = listQuery.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "input tidak valid" });
    const { q, status, limit, offset } = query.data;
    if (status !== "active" && req.user.role !== "owner" && req.user.role !== "admin") {
      return reply.code(403).send({ error: "forbidden" });
    }
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    return withTenant(req.user.tid, async (trx) => {
      let customers = trx
        .selectFrom("customers")
        .leftJoin("price_tiers", "price_tiers.id", "customers.price_tier_id")
        .select([
          "customers.id",
          "customers.name",
          "customers.phone",
          "customers.credit_limit as creditLimit",
          "customers.payment_term_days as paymentTermDays",
          "customers.is_active as isActive",
          "price_tiers.code as tier",
        ])
        .where((eb) => eb.or([
          eb("customers.name", "ilike", like),
          eb("customers.phone", "ilike", like),
        ]))
        .orderBy("customers.name")
        .orderBy("customers.id");

      if (status === "active") customers = customers.where("customers.is_active", "=", true);
      if (status === "inactive") customers = customers.where("customers.is_active", "=", false);
      return customers.limit(limit).offset(offset).execute();
    });
  });

  // limit piutang = keputusan uang, jadi hanya owner/admin
  app.post("/customers", async (req, reply) => {
    if (req.user.role !== "owner" && req.user.role !== "admin" && req.user.role !== "cashier") return reply.code(403).send({ error: "forbidden" });
    const parsed = customerBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "input tidak valid" });
    const b = parsed.data;
    if (req.user.role === "cashier" && (b.tier !== "ECER" || b.creditLimit !== 0 || b.paymentTermDays !== 0)) {
      return reply.code(403).send({ error: "kasir hanya dapat menambahkan pelanggan ecer tanpa limit piutang" });
    }
    const tenant_id = req.user.tid;

    const row = await withTenant(tenant_id, async (trx) => {
      const tier = await trx.selectFrom("price_tiers").select("id").where("code", "=", b.tier).executeTakeFirst();
      if (!tier) fail(400, `tingkat harga ${b.tier} tidak ada`);
      return trx
        .insertInto("customers")
        .values({
          tenant_id,
          name: b.name,
          phone: b.phone ?? null,
          price_tier_id: tier.id,
          credit_limit: b.creditLimit,
          payment_term_days: b.paymentTermDays,
          is_active: true,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
    });
    return reply.code(201).send(row);
  });

  app.patch("/customers/:id", async (req, reply) => {
    if (req.user.role !== "owner" && req.user.role !== "admin") return reply.code(403).send({ error: "forbidden" });
    const p = params.safeParse(req.params);
    const parsed = customerPatchBody.safeParse(req.body);
    if (!p.success || !parsed.success) return reply.code(400).send({ error: "input tidak valid" });
    const b = parsed.data;
    const customerId = p.data.id;

    const updated = await withTenant(req.user.tid, async (trx) => {
      const existing = await trx.selectFrom("customers").select("id").where("id", "=", customerId).executeTakeFirst();
      if (!existing) fail(404, "pelanggan tidak ada");

      const values: Record<string, unknown> = {};
      if (b.name !== undefined) values.name = b.name;
      if (b.phone !== undefined) values.phone = b.phone || null;
      if (b.creditLimit !== undefined) values.credit_limit = b.creditLimit;
      if (b.paymentTermDays !== undefined) values.payment_term_days = b.paymentTermDays;
      if (b.isActive !== undefined) values.is_active = b.isActive;
      if (b.tier !== undefined) {
        const tier = await trx.selectFrom("price_tiers").select("id").where("code", "=", b.tier).executeTakeFirst();
        if (!tier) fail(400, `tingkat harga ${b.tier} tidak ada`);
        values.price_tier_id = tier.id;
      }

      if (Object.keys(values).length === 0) fail(400, "tidak ada perubahan");

      return trx
        .updateTable("customers")
        .set(values)
        .where("id", "=", customerId)
        .returning(["id", "name", "phone", "credit_limit as creditLimit", "payment_term_days as paymentTermDays", "is_active as isActive"])
        .executeTakeFirstOrThrow();
    });
    return reply.send(updated);
  });

  app.get("/receivables", async (req) =>
    withTenant(req.user.tid, async (trx) => {
      const { rows } = await sql`
        select r.sale_id as "saleId", r.invoice_no as "invoiceNo", c.name as customer,
               r.total::text, r.paid::text, r.outstanding::text, r.due_date::text as "dueDate"
        from v_receivables r join customers c on c.id = r.customer_id
        order by r.due_date, r.sold_at`.execute(trx);
      return rows;
    }),
  );

  app.post("/sales/:id/payments", async (req, reply) => {
    if (req.user.role === "warehouse") return reply.code(403).send({ error: "forbidden" });
    const p = params.safeParse(req.params);
    const parsed = paymentBody.safeParse(req.body);
    if (!p.success || !parsed.success) return reply.code(400).send({ error: "input tidak valid" });
    const b = parsed.data;
    const saleId = p.data.id;
    const paymentId = b.id;
    const { tid: tenant_id, sub: userId } = req.user;

    const result = await withTenant(tenant_id, async (trx) => {
      // kunci penjualan: dua kasir tidak bisa melunasi bersamaan
      const sale = await trx.selectFrom("sales").select(["total", "status", "customer_id"]).where("id", "=", saleId).forUpdate().executeTakeFirst();
      if (!sale) fail(404, "transaksi tidak ada");

      const dup = await trx.selectFrom("payments").select("id").where("id", "=", paymentId).where("sale_id", "=", saleId).executeTakeFirst();
      if (dup) return { duplicate: true, id: dup.id };
      if (sale.status !== "completed") fail(409, "transaksi sudah void");

      const { rows } = await sql<{ paid: string }>`
        select coalesce(sum(amount), 0)::numeric(18,2)::text as paid from payments
        where sale_id = ${saleId} and voided_at is null`.execute(trx);
      const owed = cents(sale.total) - cents(rows[0]?.paid ?? "0");
      const amount = cents(b.amount);
      if (amount <= 0n || amount > owed) fail(400, `maksimal bayar ${money(owed)}`);

      await trx
        .insertInto("payments")
        .values({ id: paymentId, tenant_id, sale_id: saleId, customer_id: sale.customer_id, amount: money(amount), method: b.method, received_by: userId })
        .execute();
      return { duplicate: false, id: paymentId, outstanding: money(owed - amount) };
    });
    return reply.code(result.duplicate ? 200 : 201).send(result);
  });
}
