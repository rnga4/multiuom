-- Satu lokasi utama untuk tiap produk di tiap gudang.
CREATE TABLE product_warehouse_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  warehouse_id uuid NOT NULL,
  location text NOT NULL CHECK (length(btrim(location)) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, product_id, warehouse_id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX idx_product_warehouse_locations_warehouse
  ON product_warehouse_locations (tenant_id, warehouse_id, product_id);

ALTER TABLE product_warehouse_locations ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON product_warehouse_locations
  USING (tenant_id = current_tenant())
  WITH CHECK (tenant_id = current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON product_warehouse_locations TO app_user;

CREATE TRIGGER trg_updated_at BEFORE UPDATE ON product_warehouse_locations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
