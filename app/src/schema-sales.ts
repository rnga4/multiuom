import type { ColumnType, Generated } from "kysely";

type Id = Generated<string>;
type Numeric = ColumnType<string, number | string, number | string>;
type Stamp = ColumnType<Date, Date | undefined, Date>;

export interface SalesTables {
  warehouses: { id: Id; tenant_id: string; code: string; name: string; address: string | null; is_default: boolean; is_active: boolean };
  customers: { id: Id; tenant_id: string; name: string; phone: string | null; price_tier_id: string | null; credit_limit: Numeric; payment_term_days: number; is_active: boolean };
  sales: {
    id: Id;
    tenant_id: string;
    invoice_no: string;
    warehouse_id: string;
    customer_id: string | null;
    cashier_id: string;
    price_tier_id: string;
    status: Generated<"draft" | "completed" | "void">;
    subtotal: Numeric;
    discount: Numeric;
    total: Numeric;
    due_date: ColumnType<Date | null, string | null, string | null>;
    sold_at: ColumnType<Date, Date | undefined, Date>;
    created_at: ColumnType<Date, Date | undefined, Date>;
  };
  sale_items: {
    id: Id;
    tenant_id: string;
    sale_id: string;
    product_id: string;
    product_unit_id: string;
    qty: Numeric;
    qty_base: Numeric;
    unit_price: Numeric;
    discount: Numeric;
    line_total: Numeric;
    cost_base: Numeric;
  };
  payments: {
    id: Id;
    tenant_id: string;
    sale_id: string;
    customer_id: string | null;
    amount: Numeric;
    method: "cash" | "transfer" | "qris" | "other";
    received_by: string;
    voided_at: Stamp;
    paid_at: Stamp;
    created_at: Stamp;
  };
  stock_movements: {
    id: Id;
    tenant_id: string;
    warehouse_id: string;
    product_id: string;
    quantity_base: Numeric;
    movement_type: "sale_out" | "void_reversal" | "adjustment" | "opname" | "opening" | "purchase_in" | "transfer_in" | "transfer_out";
    ref_type: string | null;
    ref_id: string | null;
    unit_cost: Numeric | null;
    created_by: string | null;
    note: ColumnType<string | null, string | null | undefined, string | null>;
  };
  stock_balances: {
    tenant_id: string;
    warehouse_id: string;
    product_id: string;
    qty_base: Numeric;
  };
  audit_logs: {
    id: Id;
    tenant_id: string;
    user_id: string;
    action: string;
    entity: string;
    entity_id: string;
    new_data: ColumnType<unknown, string | null | undefined, string | null>;
  };
  suppliers: {
    id: Id;
    tenant_id: string;
    name: string;
    phone: string | null;
    address: string | null;
    is_active: Generated<boolean>;
  };
  purchases: {
    id: Id;
    tenant_id: string;
    po_no: string;
    supplier_id: string;
    warehouse_id: string;
    status: Generated<"draft" | "ordered" | "received" | "cancelled">;
    order_date: ColumnType<Date, string | undefined, string>;
    received_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    due_date: ColumnType<Date | null, string | null | undefined, string | null>;
    total: Numeric;
    note: string | null;
    created_by: string | null;
  };
  purchase_items: {
    id: Id;
    tenant_id: string;
    purchase_id: string;
    product_id: string;
    product_unit_id: string;
    qty: Numeric;
    qty_base: Numeric;
    unit_cost: Numeric;
    line_total: Numeric;
  };
  purchase_payments: {
    id: Id;
    tenant_id: string;
    purchase_id: string;
    amount: Numeric;
    method: "cash" | "transfer" | "qris" | "other";
    paid_at: ColumnType<Date, Date | undefined, Date>;
    note: string | null;
    voided_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  };
}
