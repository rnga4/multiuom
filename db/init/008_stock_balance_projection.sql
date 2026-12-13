BEGIN;

-- Hold writers until the historical balance has been projected and the trigger is active.
LOCK TABLE stock_movements IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE stock_balances (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  warehouse_id uuid NOT NULL,
  product_id uuid NOT NULL,
  qty_base numeric(30,4) NOT NULL,
  PRIMARY KEY (tenant_id, warehouse_id, product_id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses(tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id)
);

CREATE INDEX idx_stock_balances_product
  ON stock_balances (tenant_id, product_id, warehouse_id);

ALTER TABLE stock_balances ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_balances
  USING (tenant_id = current_tenant())
  WITH CHECK (tenant_id = current_tenant());
GRANT SELECT ON stock_balances TO app_user;
REVOKE INSERT, UPDATE, DELETE ON stock_balances FROM app_user;

INSERT INTO stock_balances (tenant_id, warehouse_id, product_id, qty_base)
SELECT tenant_id, warehouse_id, product_id, sum(quantity_base)::numeric(30,4)
FROM stock_movements
GROUP BY tenant_id, warehouse_id, product_id
HAVING sum(quantity_base) <> 0;

CREATE FUNCTION project_stock_movement() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO public.stock_balances (tenant_id, warehouse_id, product_id, qty_base)
  VALUES (NEW.tenant_id, NEW.warehouse_id, NEW.product_id, NEW.quantity_base)
  ON CONFLICT (tenant_id, warehouse_id, product_id)
  DO UPDATE SET qty_base = public.stock_balances.qty_base + EXCLUDED.qty_base;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION project_stock_movement() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION project_stock_movement() TO app_user;

CREATE TRIGGER trg_project_stock_movement
AFTER INSERT ON stock_movements
FOR EACH ROW EXECUTE FUNCTION project_stock_movement();

CREATE OR REPLACE VIEW v_stock_balance WITH (security_invoker = true) AS
-- Keep the existing view's unconstrained numeric column type unchanged.
SELECT tenant_id, warehouse_id, product_id, qty_base::numeric AS qty_base
FROM stock_balances;

COMMIT;
