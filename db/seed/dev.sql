-- =====================================================================
-- DATA DEMO UNTUK DEVELOPMENT. Hapus file ini sebelum deploy produksi.
-- Isi: 1 toko demo, 2 produk (semen & kabel) buat ngetes multi-satuan.
-- =====================================================================
DO $$
DECLARE
  t uuid; wh uuid; ecer uuid; grosir uuid;
  u_kg uuid; u_sak uuid; u_m uuid; u_roll uuid;
  p_semen uuid; p_kabel uuid;
  pu_kg uuid; pu_sak uuid; pu_m uuid; pu_roll uuid;
BEGIN
  INSERT INTO tenants (slug, name, plan, status)
  VALUES ('demo', 'Toko Bangunan Demo', 'pro', 'active')
  RETURNING id INTO t;

  PERFORM seed_tenant_defaults(t);

  SELECT id INTO wh     FROM warehouses  WHERE tenant_id = t AND is_default;
  SELECT id INTO ecer   FROM price_tiers WHERE tenant_id = t AND code = 'ECER';
  SELECT id INTO grosir FROM price_tiers WHERE tenant_id = t AND code = 'GROSIR';
  SELECT id INTO u_kg   FROM units WHERE tenant_id = t AND code = 'kg';
  SELECT id INTO u_sak  FROM units WHERE tenant_id = t AND code = 'sak';
  SELECT id INTO u_m    FROM units WHERE tenant_id = t AND code = 'm';
  SELECT id INTO u_roll FROM units WHERE tenant_id = t AND code = 'roll';

  -- Semen: satuan dasar kg, 1 sak = 40 kg
  INSERT INTO products (tenant_id, sku, name, base_unit_id, min_stock, cost_price)
  VALUES (t, 'SMN-001', 'Semen 40 kg', u_kg, 400, 1500) RETURNING id INTO p_semen;

  INSERT INTO product_units (tenant_id, product_id, unit_id, conversion)
  VALUES (t, p_semen, u_kg, 1) RETURNING id INTO pu_kg;
  INSERT INTO product_units (tenant_id, product_id, unit_id, conversion, is_default_sale, is_default_purchase)
  VALUES (t, p_semen, u_sak, 40, true, true) RETURNING id INTO pu_sak;

  INSERT INTO product_prices (tenant_id, product_unit_id, price_tier_id, min_qty, price) VALUES
    (t, pu_kg,  ecer,   1,  1700),
    (t, pu_sak, ecer,   1,  65000),
    (t, pu_sak, grosir, 1,  62000),
    (t, pu_sak, grosir, 20, 60000);   -- beli >= 20 sak, harga grosir lebih murah

  -- Kabel: satuan dasar meter, 1 roll = 100 m
  INSERT INTO products (tenant_id, sku, name, base_unit_id, min_stock, cost_price)
  VALUES (t, 'KBL-001', 'Kabel NYM 2x1.5', u_m, 200, 7500) RETURNING id INTO p_kabel;

  INSERT INTO product_units (tenant_id, product_id, unit_id, conversion, is_default_sale)
  VALUES (t, p_kabel, u_m, 1, true) RETURNING id INTO pu_m;
  INSERT INTO product_units (tenant_id, product_id, unit_id, conversion, is_default_purchase)
  VALUES (t, p_kabel, u_roll, 100, true) RETURNING id INTO pu_roll;

  INSERT INTO product_prices (tenant_id, product_unit_id, price_tier_id, min_qty, price) VALUES
    (t, pu_m,    ecer,   1, 9000),
    (t, pu_roll, ecer,   1, 850000),
    (t, pu_roll, grosir, 1, 820000);

  -- Stok awal
  INSERT INTO stock_movements (tenant_id, warehouse_id, product_id, quantity_base, movement_type, note) VALUES
    (t, wh, p_semen, 4000, 'opening', 'stok awal demo (100 sak)'),
    (t, wh, p_kabel, 1000, 'opening', 'stok awal demo (10 roll)');
END $$;
