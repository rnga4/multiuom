-- Speed up the substring searches used by the POS and master/history screens.
-- CONCURRENTLY keeps normal reads and writes available while each index is built.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_products_sku_trgm
  ON products USING gin (sku gin_trgm_ops);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_product_units_barcode_trgm
  ON product_units USING gin (barcode gin_trgm_ops)
  WHERE barcode IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_customers_name_trgm
  ON customers USING gin (name gin_trgm_ops);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_customers_phone_trgm
  ON customers USING gin (phone gin_trgm_ops)
  WHERE phone IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sales_invoice_no_trgm
  ON sales USING gin (invoice_no gin_trgm_ops);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_suppliers_name_trgm
  ON suppliers USING gin (name gin_trgm_ops);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_purchases_po_no_trgm
  ON purchases USING gin (po_no gin_trgm_ops);
