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
      const summaryRes = await sql<{
        todayTotal: string;
        todayCount: string;
        monthTotal: string;
        monthCount: string;
        purchasesTotal: string;
        purchasesCount: string;
        receivablesTotal: string;
        receivablesCount: string;
        payablesTotal: string;
        payablesCount: string;
        stockValue: string;
        lowStockCount: string;
        activeProducts: string;
        activeWarehouses: string;
        overdueReceivablesTotal: string;
        overdueReceivablesCount: string;
        overduePayablesTotal: string;
        overduePayablesCount: string;
      }>`
        with sales_summary as (
          select
            coalesce(sum(total) filter (where status = 'completed' and (sold_at at time zone 'Asia/Jakarta')::date = (now() at time zone 'Asia/Jakarta')::date), 0)::text as today_total,
            count(*) filter (where status = 'completed' and (sold_at at time zone 'Asia/Jakarta')::date = (now() at time zone 'Asia/Jakarta')::date)::text as today_count,
            coalesce(sum(total) filter (where status = 'completed' and sold_at >= now() - interval '30 days'), 0)::text as month_total,
            count(*) filter (where status = 'completed' and sold_at >= now() - interval '30 days')::text as month_count
          from sales
        ),
        purchase_summary as (
          select
            coalesce(sum(total) filter (where status = 'received' and order_date >= (now() at time zone 'Asia/Jakarta')::date - interval '30 days'), 0)::text as month_total,
            count(*) filter (where status = 'received' and order_date >= (now() at time zone 'Asia/Jakarta')::date - interval '30 days')::text as month_count
          from purchases
        ),
        receivables as materialized (select due_date, outstanding from v_receivables),
        payables as materialized (select due_date, outstanding from v_payables),
        stock_by_product as (
          select product_id, sum(qty_base) as qty
          from v_stock_balance
          group by product_id
        ),
        inventory_summary as (
          select
            coalesce(sum(greatest(coalesce(stock_by_product.qty, 0), 0) * products.cost_price), 0)::text as stock_value,
            count(*) filter (where products.is_active and products.track_stock and coalesce(stock_by_product.qty, 0) <= products.min_stock)::text as low_stock_count,
            count(*) filter (where products.is_active)::text as active_products,
            (select count(*)::text from warehouses where is_active) as active_warehouses
          from products
          left join stock_by_product on stock_by_product.product_id = products.id
        )
        select
          sales_summary.today_total as "todayTotal",
          sales_summary.today_count as "todayCount",
          sales_summary.month_total as "monthTotal",
          sales_summary.month_count as "monthCount",
          purchase_summary.month_total as "purchasesTotal",
          purchase_summary.month_count as "purchasesCount",
          (select coalesce(sum(outstanding), 0)::text from receivables) as "receivablesTotal",
          (select count(*)::text from receivables) as "receivablesCount",
          (select coalesce(sum(outstanding), 0)::text from payables) as "payablesTotal",
          (select count(*)::text from payables) as "payablesCount",
          inventory_summary.stock_value as "stockValue",
          inventory_summary.low_stock_count as "lowStockCount",
          inventory_summary.active_products as "activeProducts",
          inventory_summary.active_warehouses as "activeWarehouses",
          (select coalesce(sum(outstanding), 0)::text from receivables where due_date < (now() at time zone 'Asia/Jakarta')::date) as "overdueReceivablesTotal",
          (select count(*)::text from receivables where due_date < (now() at time zone 'Asia/Jakarta')::date) as "overdueReceivablesCount",
          (select coalesce(sum(outstanding), 0)::text from payables where due_date < (now() at time zone 'Asia/Jakarta')::date) as "overduePayablesTotal",
          (select count(*)::text from payables where due_date < (now() at time zone 'Asia/Jakarta')::date) as "overduePayablesCount"
        from sales_summary
        cross join purchase_summary
        cross join inventory_summary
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
        ), recent_sales as materialized (
          select id, total, sold_at
          from sales
          where status = 'completed'
            and sold_at >= (((now() at time zone 'Asia/Jakarta')::date - 13)::timestamp at time zone 'Asia/Jakarta')
            and sold_at < (((now() at time zone 'Asia/Jakarta')::date + 1)::timestamp at time zone 'Asia/Jakarta')
        )
        select
          days.d::text as "day",
          coalesce(sum(s.total), 0)::text as "total",
          count(s.id)::text as "count"
        from days
        left join recent_sales s
          on (s.sold_at at time zone 'Asia/Jakarta')::date = days.d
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

      // piutang yang sudah lewat jatuh tempo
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

      const summary = summaryRes.rows[0] ?? {
        todayTotal: "0", todayCount: "0", monthTotal: "0", monthCount: "0",
        purchasesTotal: "0", purchasesCount: "0", receivablesTotal: "0", receivablesCount: "0",
        payablesTotal: "0", payablesCount: "0", stockValue: "0", lowStockCount: "0",
        activeProducts: "0", activeWarehouses: "0", overdueReceivablesTotal: "0",
        overdueReceivablesCount: "0", overduePayablesTotal: "0", overduePayablesCount: "0",
      };

      return {
        salesToday: { total: summary.todayTotal, count: Number(summary.todayCount) },
        sales30d: { total: summary.monthTotal, count: Number(summary.monthCount) },
        purchases30d: { total: summary.purchasesTotal, count: Number(summary.purchasesCount) },
        receivables: { total: summary.receivablesTotal, count: Number(summary.receivablesCount) },
        payables: { total: summary.payablesTotal, count: Number(summary.payablesCount) },
        inventory: {
          estimatedCostValue: summary.stockValue,
          lowStockCount: Number(summary.lowStockCount),
          activeProducts: Number(summary.activeProducts),
          activeWarehouses: Number(summary.activeWarehouses),
        },
        lowStockItems: lowStockRes.rows,
        recentSales: recentSalesRes.rows,
        salesDaily: dailyRes.rows.map((r) => ({ day: r.day, total: r.total, count: Number(r.count) })),
        topProducts30d: topProductsRes.rows,
        overdue: {
          receivables: {
            total: summary.overdueReceivablesTotal,
            count: Number(summary.overdueReceivablesCount),
            items: overdueRecItemsRes.rows,
          },
          payables: { total: summary.overduePayablesTotal, count: Number(summary.overduePayablesCount) },
        },
      };
    });
  });
}
