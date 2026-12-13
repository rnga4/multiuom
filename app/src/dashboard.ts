import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { requireAuth } from "./auth.js";
import { withTenant } from "./db.js";

export async function dashboardRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  app.get("/dashboard/summary", async (req, reply) => {
    if (req.user.role !== "owner") {
      return reply.code(403).send({ error: "forbidden" });
    }

    return withTenant(req.user.tid, async (trx) => {
      const salesRes = await sql<{
        todayTotal: string;
        todayCount: string;
        monthTotal: string;
        monthCount: string;
      }>`
        select
          coalesce(sum(total) filter (where status = 'completed' and (sold_at at time zone 'Asia/Jakarta')::date = (now() at time zone 'Asia/Jakarta')::date), 0)::text as "todayTotal",
          count(*) filter (where status = 'completed' and (sold_at at time zone 'Asia/Jakarta')::date = (now() at time zone 'Asia/Jakarta')::date)::text as "todayCount",
          coalesce(sum(total) filter (where status = 'completed' and sold_at >= now() - interval '30 days'), 0)::text as "monthTotal",
          count(*) filter (where status = 'completed' and sold_at >= now() - interval '30 days')::text as "monthCount"
        from sales
      `.execute(trx);

      const purchasesRes = await sql<{
        monthTotal: string;
        monthCount: string;
      }>`
        select
          coalesce(sum(total) filter (where status = 'received' and order_date >= (now() at time zone 'Asia/Jakarta')::date - interval '30 days'), 0)::text as "monthTotal",
          count(*) filter (where status = 'received' and order_date >= (now() at time zone 'Asia/Jakarta')::date - interval '30 days')::text as "monthCount"
        from purchases
      `.execute(trx);

      const recRes = await sql<{ totalOutstanding: string; count: string }>`
        select
          coalesce(sum(outstanding), 0)::text as "totalOutstanding",
          count(*)::text as "count"
        from v_receivables
      `.execute(trx);

      const payRes = await sql<{ totalOutstanding: string; count: string }>`
        select
          coalesce(sum(outstanding), 0)::text as "totalOutstanding",
          count(*)::text as "count"
        from v_payables
      `.execute(trx);

      const stockValRes = await sql<{
        stockValue: string;
        lowStockCount: string;
        activeProducts: string;
        activeWarehouses: string;
      }>`
        with bal as (
          select product_id, coalesce(sum(qty_base), 0) as qty
          from v_stock_balance
          group by product_id
        )
        select
          coalesce(sum(greatest(coalesce(b.qty, 0), 0) * p.cost_price), 0)::text as "stockValue",
          count(*) filter (where p.is_active and p.track_stock and coalesce(b.qty, 0) <= p.min_stock)::text as "lowStockCount",
          count(*) filter (where p.is_active)::text as "activeProducts",
          (select count(*)::text from warehouses where is_active) as "activeWarehouses"
        from products p
        left join bal b on b.product_id = p.id
      `.execute(trx);

      const lowStockRes = await sql<{
        id: string;
        sku: string;
        name: string;
        qtyBase: string;
        minStock: string;
      }>`
        select
          p.id,
          p.sku,
          p.name,
          coalesce(sum(v.qty_base), 0)::text as "qtyBase",
          p.min_stock::text as "minStock"
        from products p
        left join v_stock_balance v on v.product_id = p.id
        where p.is_active and p.track_stock
        group by p.id, p.sku, p.name, p.min_stock
        having coalesce(sum(v.qty_base), 0) <= p.min_stock
        order by coalesce(sum(v.qty_base), 0) asc
        limit 8
      `.execute(trx);

      const recentSalesRes = await sql<{
        id: string;
        invoiceNo: string;
        total: string;
        status: string;
        soldAt: Date | string;
      }>`
        select
          id,
          invoice_no as "invoiceNo",
          total::text as "total",
          status,
          sold_at as "soldAt"
        from sales
        order by sold_at desc
        limit 5
      `.execute(trx);

      const s = salesRes.rows[0] ?? { todayTotal: "0", todayCount: "0", monthTotal: "0", monthCount: "0" };
      const pu = purchasesRes.rows[0] ?? { monthTotal: "0", monthCount: "0" };
      const rc = recRes.rows[0] ?? { totalOutstanding: "0", count: "0" };
      const py = payRes.rows[0] ?? { totalOutstanding: "0", count: "0" };
      const sv = stockValRes.rows[0] ?? {
        stockValue: "0",
        lowStockCount: "0",
        activeProducts: "0",
        activeWarehouses: "0",
      };

      return {
        salesToday: { total: s.todayTotal, count: Number(s.todayCount) },
        sales30d: { total: s.monthTotal, count: Number(s.monthCount) },
        purchases30d: { total: pu.monthTotal, count: Number(pu.monthCount) },
        receivables: { total: rc.totalOutstanding, count: Number(rc.count) },
        payables: { total: py.totalOutstanding, count: Number(py.count) },
        inventory: {
          estimatedCostValue: sv.stockValue,
          lowStockCount: Number(sv.lowStockCount),
          activeProducts: Number(sv.activeProducts),
          activeWarehouses: Number(sv.activeWarehouses),
        },
        lowStockItems: lowStockRes.rows,
        recentSales: recentSalesRes.rows,
      };
    });
  });
}
