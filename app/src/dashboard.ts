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

      // omzet 14 hari terakhir (zona Jakarta), hari tanpa transaksi diisi 0
      const dailyRes = await sql<{ day: string; total: string; count: string }>`
        with days as (
          select generate_series(
            (now() at time zone 'Asia/Jakarta')::date - 13,
            (now() at time zone 'Asia/Jakarta')::date,
            interval '1 day'
          )::date as d
        )
        select
          days.d::text as "day",
          coalesce(sum(s.total), 0)::text as "total",
          count(s.id)::text as "count"
        from days
        left join sales s
          on s.status = 'completed'
         and (s.sold_at at time zone 'Asia/Jakarta')::date = days.d
        group by days.d
        order by days.d
      `.execute(trx);

      // 5 produk dengan omzet terbesar dalam 30 hari (nota void tidak dihitung)
      const topProductsRes = await sql<{
        id: string;
        sku: string;
        name: string;
        baseUnit: string;
        qtyBase: string;
        revenue: string;
      }>`
        select
          p.id,
          p.sku,
          p.name,
          u.code as "baseUnit",
          sum(si.qty_base)::text as "qtyBase",
          sum(si.line_total)::text as "revenue"
        from sale_items si
        join sales s on s.id = si.sale_id
        join products p on p.id = si.product_id
        join units u on u.id = p.base_unit_id
        where s.status = 'completed'
          and s.sold_at >= now() - interval '30 days'
        group by p.id, p.sku, p.name, u.code
        order by sum(si.line_total) desc
        limit 5
      `.execute(trx);

      // piutang & hutang yang sudah lewat jatuh tempo
      const overdueRecRes = await sql<{ total: string; count: string }>`
        select
          coalesce(sum(outstanding), 0)::text as "total",
          count(*)::text as "count"
        from v_receivables
        where due_date < (now() at time zone 'Asia/Jakarta')::date
      `.execute(trx);

      const overdueRecItemsRes = await sql<{
        saleId: string;
        invoiceNo: string;
        customer: string | null;
        dueDate: string;
        outstanding: string;
        daysLate: number;
      }>`
        select
          r.sale_id as "saleId",
          r.invoice_no as "invoiceNo",
          c.name as "customer",
          r.due_date::text as "dueDate",
          r.outstanding::text as "outstanding",
          ((now() at time zone 'Asia/Jakarta')::date - r.due_date) as "daysLate"
        from v_receivables r
        left join customers c on c.id = r.customer_id
        where r.due_date < (now() at time zone 'Asia/Jakarta')::date
        order by r.due_date asc
        limit 5
      `.execute(trx);

      const overduePayRes = await sql<{ total: string; count: string }>`
        select
          coalesce(sum(outstanding), 0)::text as "total",
          count(*)::text as "count"
        from v_payables
        where due_date < (now() at time zone 'Asia/Jakarta')::date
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
      const orc = overdueRecRes.rows[0] ?? { total: "0", count: "0" };
      const opy = overduePayRes.rows[0] ?? { total: "0", count: "0" };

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
        salesDaily: dailyRes.rows.map((r) => ({ day: r.day, total: r.total, count: Number(r.count) })),
        topProducts30d: topProductsRes.rows,
        overdue: {
          receivables: { total: orc.total, count: Number(orc.count), items: overdueRecItemsRes.rows },
          payables: { total: opy.total, count: Number(opy.count) },
        },
      };
    });
  });
}
