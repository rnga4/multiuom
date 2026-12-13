-- satuan item harus milik produknya
ALTER TABLE product_units ADD CONSTRAINT uq_pu_product UNIQUE (tenant_id, product_id, id);
ALTER TABLE sale_items ADD CONSTRAINT fk_sale_items_unit_product
  FOREIGN KEY (tenant_id, product_id, product_unit_id) REFERENCES product_units (tenant_id, product_id, id);
ALTER TABLE purchase_items ADD CONSTRAINT fk_purchase_items_unit_product
  FOREIGN KEY (tenant_id, product_id, product_unit_id) REFERENCES product_units (tenant_id, product_id, id);

-- maksimal satu default per toko
CREATE UNIQUE INDEX uq_warehouse_default ON warehouses (tenant_id) WHERE is_default;
CREATE UNIQUE INDEX uq_price_tier_default ON price_tiers (tenant_id) WHERE is_default;

-- hak akses
REVOKE UPDATE ON tenants FROM app_user;
GRANT UPDATE (name) ON tenants TO app_user;
REVOKE DELETE ON sales, purchases FROM app_user;
REVOKE UPDATE, DELETE ON payments, purchase_payments FROM app_user;
