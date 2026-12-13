export interface Price {
  tier: string;
  minQty: string;
  price: string;
}
export interface ProductUnit {
  id: string;
  unit: string;
  conversion: string;
  barcode: string | null;
  isDefaultSale: boolean;
  isDefaultPurchase: boolean;
  prices: Price[];
}
export interface Product {
  id: string;
  sku: string;
  name: string;
  baseUnit: string;
  minStock?: number | string;
  isActive?: boolean;
  costPrice?: string;
  units: ProductUnit[];
}
export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  creditLimit: string;
  paymentTermDays: number;
  tier: string | null;
  isActive?: boolean;
}
export interface Tier {
  code: string;
  name: string;
  isDefault: boolean;
}
export interface Me {
  id: string;
  name: string;
  email: string;
  role: "owner" | "admin" | "cashier" | "warehouse";
}
export interface SaleRow {
  id: string;
  invoiceNo: string;
  soldAt: string;
  total: string;
  status: string;
  customer: string | null;
}
export interface SaleDetail extends SaleRow {
  subtotal: string;
  discount: string;
  dueDate: string | null;
  items: { name: string; unit: string; qty: string; unitPrice: string; discount: string; lineTotal: string }[];
  payments: { amount: string; method: string; paidAt: string }[];
}
export interface Receivable {
  saleId: string;
  invoiceNo: string;
  customer: string;
  total: string;
  paid: string;
  outstanding: string;
  dueDate: string | null;
}
export interface ReceivablesResponse {
  items: Receivable[];
  total: string;
  summary: {
    totalOutstanding: string;
    notDueAmount: string;
    notDueCount: string;
    overdue1to30Amount: string;
    overdue1to30Count: string;
    overdue31to60Amount: string;
    overdue31to60Count: string;
    overdueOver60Amount: string;
    overdueOver60Count: string;
  };
}
export interface StockRow {
  productId: string;
  sku: string;
  name: string;
  qtyBase: string;
  unit: string;
  minStock: string;
  bigUnits: { unit: string; conversion: string }[];
}
export interface StockListResponse {
  items: StockRow[];
  total: number;
  counts: { all: number; low: number; out: number };
}
export interface StockLocation {
  productId: string;
  warehouseId: string;
  sku: string;
  productName: string;
  warehouseCode: string;
  warehouseName: string;
  location: string;
}
export interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: "owner" | "admin" | "cashier" | "warehouse";
  is_active: boolean;
}

export interface UserForm {
  email: string;
  name: string;
  password: string;
  role: "owner" | "admin" | "cashier" | "warehouse";
}

export interface CustomerForm {
  name: string;
  phone: string;
  tier: string;
  creditLimit: number;
  paymentTermDays: number;
}

export interface ProductUnitForm {
  unit: string;
  conversion: number;
  barcode: string;
  isDefaultSale: boolean;
  isDefaultPurchase: boolean;
  prices: { tier: string; minQty: number; price: number }[];
}

export interface ProductForm {
  sku: string;
  name: string;
  baseUnit: string;
  minStock: number;
  costPrice: number;
  units: ProductUnitForm[];
}
export interface PurchaseRow {
  id: string;
  poNo: string;
  orderDate: string;
  dueDate: string | null;
  total: string;
  paid: string;
  outstanding: string;
  supplier: string;
  note: string | null;
}

export const rupiah = (v: string | number) =>
  "Rp " + Number(v).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const tanggal = (iso: string) => new Date(iso).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" });
