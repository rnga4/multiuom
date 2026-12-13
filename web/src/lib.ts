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
  prices: Price[];
}
export interface Product {
  id: string;
  sku: string;
  name: string;
  baseUnit: string;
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
export interface StockRow {
  sku: string;
  name: string;
  qtyBase: string;
  unit: string;
}
export interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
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
