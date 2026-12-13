import type { ColumnType, Generated } from "kysely";
import type { SalesTables } from "./schema-sales.js";

export type Role = "owner" | "admin" | "cashier" | "warehouse";

type Id = Generated<string>;
/** numeric Postgres dibaca sebagai string supaya presisi uang tidak hilang */
type Numeric = ColumnType<string, number, number>;

export interface DB extends SalesTables {
  tenants: { id: string; status: "trial" | "active" | "suspended" | "closed" };
  users: {
    id: Id;
    tenant_id: string;
    name: string;
    email: string;
    password_hash: string;
    role: Role;
    is_active: Generated<boolean>;
    token_version: Generated<number>;
  };
  units: { id: Id; tenant_id: string; code: string; name: string };
  price_tiers: { id: Id; tenant_id: string; code: string; name: string; is_default: boolean };
  products: {
    id: Id;
    tenant_id: string;
    sku: string;
    name: string;
    base_unit_id: string;
    track_stock: Generated<boolean>;
    min_stock: Numeric;
    cost_price: Numeric;
    is_active: Generated<boolean>;
  };
  product_units: {
    id: Id;
    tenant_id: string;
    product_id: string;
    unit_id: string;
    conversion: Numeric;
    barcode: string | null;
    is_default_sale: boolean;
    is_default_purchase: boolean;
  };
  product_prices: {
    id: Id;
    tenant_id: string;
    product_unit_id: string;
    price_tier_id: string;
    min_qty: Numeric;
    price: Numeric;
  };
  product_warehouse_locations: {
    id: Id;
    tenant_id: string;
    product_id: string;
    warehouse_id: string;
    location: string;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
  };
}
