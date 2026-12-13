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
interface ReceivableRow {
  saleId: string;
  invoiceNo: string;
  customer: string;
  total: string;
  paid: string;
  outstanding: string;
  dueDate: string | null;
}
interface ReceivableSummary {
  totalOutstanding: string;
  notDueAmount: string;
  notDueCount: string;
  overdue1to30Amount: string;
  overdue1to30Count: string;
  overdue31to60Amount: string;
  overdue31to60Count: string;
  overdueOver60Amount: string;
  overdueOver60Count: string;
}
const emptyReceivableSummary: ReceivableSummary = {
  totalOutstanding: "0", notDueAmount: "0", notDueCount: "0",
  overdue1to30Amount: "0", overdue1to30Count: "0",
  overdue31to60Amount: "0", overdue31to60Count: "0",
  overdueOver60Amount: "0", overdueOver60Count: "0",
};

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

  app.get("/receivables", async (req, reply) => {
    const query = z.object({
      filter: z.enum(["all", "not-due", "due-today", "overdue", "no-date"]).default("all"),
      limit: z.coerce.number().int().min(1).max(100).default(50),
      offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
    }).safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "filter piutang tidak valid" });
    return withTenant(req.user.tid, async (trx) => {
      const { rows } = await sql<{
        total: string;
        items: ReceivableRow[];
        summary: ReceivableSummary;
      }>`
        with today as materialized (
          select (now() at time zone 'Asia/Jakarta')::date as day
        ), receivables as materialized (
          select r.sale_id, r.invoice_no, c.name as customer, r.total, r.paid,
                 r.outstanding, r.due_date, r.sold_at
          from v_receivables r
          join customers c on c.id = r.customer_id
        ), summary as (
          select
            coalesce(sum(outstanding), 0)::text as total_outstanding,
            coalesce(sum(outstanding) filter (where due_date is null or due_date >= today.day), 0)::text as not_due_amount,
            count(*) filter (where due_date is null or due_date >= today.day)::text as not_due_count,
            coalesce(sum(outstanding) filter (where due_date < today.day and due_date >= today.day - 30), 0)::text as overdue_1_30_amount,
            count(*) filter (where due_date < today.day and due_date >= today.day - 30)::text as overdue_1_30_count,
            coalesce(sum(outstanding) filter (where due_date < today.day - 30 and due_date >= today.day - 60), 0)::text as overdue_31_60_amount,
            count(*) filter (where due_date < today.day - 30 and due_date >= today.day - 60)::text as overdue_31_60_count,
            coalesce(sum(outstanding) filter (where due_date < today.day - 60), 0)::text as overdue_60_amount,
            count(*) filter (where due_date < today.day - 60)::text as overdue_60_count
          from receivables cross join today
        ), filtered as materialized (
          select receivables.* from receivables cross join today
          where (${query.data.filter} = 'all'
            or (${query.data.filter} = 'not-due' and due_date > today.day)
            or (${query.data.filter} = 'due-today' and due_date = today.day)
            or (${query.data.filter} = 'overdue' and due_date < today.day)
            or (${query.data.filter} = 'no-date' and due_date is null))
        ), page as (
          select * from filtered order by due_date, sold_at, sale_id
          limit ${query.data.limit} offset ${query.data.offset}
        )
        select
          (select count(*)::text from filtered) as total,
          json_build_object(
            'totalOutstanding', summary.total_outstanding,
            'notDueAmount', summary.not_due_amount, 'notDueCount', summary.not_due_count,
            'overdue1to30Amount', summary.overdue_1_30_amount, 'overdue1to30Count', summary.overdue_1_30_count,
            'overdue31to60Amount', summary.overdue_31_60_amount, 'overdue31to60Count', summary.overdue_31_60_count,
            'overdueOver60Amount', summary.overdue_60_amount, 'overdueOver60Count', summary.overdue_60_count
          ) as summary,
          coalesce((select json_agg(json_build_object(
            'saleId', sale_id, 'invoiceNo', invoice_no, 'customer', customer,
            'total', total::text, 'paid', paid::text, 'outstanding', outstanding::text,
            'dueDate', due_date::text
          ) order by due_date, sold_at, sale_id) from page), '[]'::json) as items
        from summary
      `.execute(trx);
      return rows[0] ?? { total: "0", items: [], summary: emptyReceivableSummary };
    });
  });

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
