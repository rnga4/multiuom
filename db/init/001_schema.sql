-- =====================================================================
-- multi-uom : skema MVP toko material (multi-tenant + multi-satuan)
--
-- Prinsip desain:
--  * Semua PK = UUID  -> aman dibuat di kasir yang lagi offline
--  * Semua tabel bisnis punya tenant_id + Row Level Security (RLS)
--  * FK komposit (tenant_id, id) -> data satu toko tidak bisa nyambung ke toko lain
--  * Stok = SUM(stock_movements.quantity_base), bukan angka yang di-update
--  * qty_base = jumlah dalam SATUAN DASAR produk (acuan semua hitungan stok)
--  * Piutang/hutang dihitung dari transaksi - pembayaran (lihat view di bawah)
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------------------------------------------------------------------
-- Helper
-- ---------------------------------------------------------------------
CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Tenant aktif untuk koneksi ini. Backend WAJIB menjalankan di awal transaksi:
--   SELECT set_config('app.tenant_id', '<uuid-tenant>', true);
CREATE FUNCTION current_tenant() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.tenant_id', true), '')::uuid
$$;

-- ---------------------------------------------------------------------
-- Tenant & user
-- ---------------------------------------------------------------------
CREATE TABLE tenants (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          text NOT NULL UNIQUE,            -- dipakai untuk subdomain: slug.domainmu.com
  name          text NOT NULL,
  plan          text NOT NULL DEFAULT 'basic' CHECK (plan IN ('basic','pro','business')),
  status        text NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','suspended','closed')),
  trial_ends_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name          text NOT NULL,
  email         text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('owner','admin','cashier','warehouse')),
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, email)
);

-- ---------------------------------------------------------------------
-- Master: gudang, kategori, satuan, tingkat harga
-- ---------------------------------------------------------------------
CREATE TABLE warehouses (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code       text NOT NULL,
  name       text NOT NULL,
  address    text,
  is_default boolean NOT NULL DEFAULT false,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

CREATE TABLE categories (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL,
  parent_id  uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES categories (tenant_id, id)
);

CREATE TABLE units (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code       text NOT NULL,                      -- sak, kg, m, roll, dus, ...
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

CREATE TABLE price_tiers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code       text NOT NULL,                      -- ECER, GROSIR, KONTRAKTOR
  name       text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

-- ---------------------------------------------------------------------
-- Produk + multi satuan + harga bertingkat
-- ---------------------------------------------------------------------
CREATE TABLE products (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sku          text NOT NULL,
  name         text NOT NULL,
  category_id  uuid,
  base_unit_id uuid NOT NULL,                    -- satuan dasar = acuan stok
  track_stock  boolean NOT NULL DEFAULT true,
  min_stock    numeric(18,4) NOT NULL DEFAULT 0, -- dalam satuan dasar
  cost_price   numeric(18,4) NOT NULL DEFAULT 0, -- HPP rata-rata per satuan dasar
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, sku),
  FOREIGN KEY (tenant_id, category_id)  REFERENCES categories (tenant_id, id),
  FOREIGN KEY (tenant_id, base_unit_id) REFERENCES units (tenant_id, id)
);
CREATE INDEX idx_products_name_trgm ON products USING gin (name gin_trgm_ops);

-- Satuan yang boleh dipakai untuk sebuah produk.
-- conversion = berapa satuan dasar dalam 1 satuan ini.
--   Semen (dasar kg): kg=1, sak=40       Kabel (dasar m): m=1, roll=100
-- Satuan dasar WAJIB punya baris dengan conversion = 1 (dijaga oleh aplikasi).
CREATE TABLE product_units (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id          uuid NOT NULL,
  unit_id             uuid NOT NULL,
  conversion          numeric(18,6) NOT NULL CHECK (conversion > 0),
  barcode             text,
  is_default_sale     boolean NOT NULL DEFAULT false,
  is_default_purchase boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, product_id, unit_id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, unit_id)    REFERENCES units (tenant_id, id)
);
CREATE UNIQUE INDEX uq_product_units_barcode
  ON product_units (tenant_id, barcode) WHERE barcode IS NOT NULL;
CREATE UNIQUE INDEX uq_product_units_default_sale
  ON product_units (tenant_id, product_id) WHERE is_default_sale;
CREATE UNIQUE INDEX uq_product_units_default_purchase
  ON product_units (tenant_id, product_id) WHERE is_default_purchase;

-- Harga per satuan per tingkat harga. min_qty untuk harga naik-turun sesuai jumlah
-- (misal beli >= 10 sak lebih murah). Harga berlaku = baris dengan min_qty terbesar <= qty.
CREATE TABLE product_prices (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_unit_id uuid NOT NULL,
  price_tier_id   uuid NOT NULL,
  min_qty         numeric(18,4) NOT NULL DEFAULT 1 CHECK (min_qty > 0),
  price           numeric(18,2) NOT NULL CHECK (price >= 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, product_unit_id, price_tier_id, min_qty),
  FOREIGN KEY (tenant_id, product_unit_id) REFERENCES product_units (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, price_tier_id)   REFERENCES price_tiers (tenant_id, id)
);

-- ---------------------------------------------------------------------
-- Pelanggan & supplier
-- ---------------------------------------------------------------------
CREATE TABLE customers (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name              text NOT NULL,
  phone             text,
  address           text,
  price_tier_id     uuid,                        -- tingkat harga default pelanggan ini
  credit_limit      numeric(18,2) NOT NULL DEFAULT 0,
  payment_term_days integer NOT NULL DEFAULT 0,
  notes             text,
  is_active         boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, price_tier_id) REFERENCES price_tiers (tenant_id, id)
);

CREATE TABLE suppliers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL,
  phone      text,
  address    text,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

-- ---------------------------------------------------------------------
-- Penjualan
-- ---------------------------------------------------------------------
CREATE TABLE sales (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_no        text NOT NULL,               -- offline: pakai prefix per perangkat
  warehouse_id      uuid NOT NULL,
  customer_id       uuid,                        -- NULL = pembeli umum
  cashier_id        uuid NOT NULL,
  price_tier_id     uuid,
  status            text NOT NULL DEFAULT 'completed' CHECK (status IN ('draft','completed','void')),
  subtotal          numeric(18,2) NOT NULL DEFAULT 0,
  discount          numeric(18,2) NOT NULL DEFAULT 0,
  total             numeric(18,2) NOT NULL DEFAULT 0,
  due_date          date,                        -- diisi kalau jual tempo
  note              text,
  sold_at           timestamptz NOT NULL DEFAULT now(),
  device_id         text,                        -- untuk sinkronisasi offline
  client_created_at timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, invoice_no),
  FOREIGN KEY (tenant_id, warehouse_id)  REFERENCES warehouses (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id)   REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, cashier_id)    REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, price_tier_id) REFERENCES price_tiers (tenant_id, id)
);
CREATE INDEX idx_sales_sold_at  ON sales (tenant_id, sold_at DESC);
CREATE INDEX idx_sales_customer ON sales (tenant_id, customer_id);

CREATE TABLE sale_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sale_id         uuid NOT NULL,
  product_id      uuid NOT NULL,
  product_unit_id uuid NOT NULL,                 -- satuan yang dipilih kasir (sak/kg/...)
  qty             numeric(18,4) NOT NULL CHECK (qty > 0),
  qty_base        numeric(18,4) NOT NULL CHECK (qty_base > 0), -- qty x conversion
  unit_price      numeric(18,2) NOT NULL CHECK (unit_price >= 0),
  discount        numeric(18,2) NOT NULL DEFAULT 0,
  line_total      numeric(18,2) NOT NULL,
  cost_base       numeric(18,4) NOT NULL DEFAULT 0, -- snapshot HPP per satuan dasar (untuk laba)
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id)         REFERENCES sales (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id)      REFERENCES products (tenant_id, id),
  FOREIGN KEY (tenant_id, product_unit_id) REFERENCES product_units (tenant_id, id)
);
CREATE INDEX idx_sale_items_sale    ON sale_items (tenant_id, sale_id);
CREATE INDEX idx_sale_items_product ON sale_items (tenant_id, product_id);

-- Pembayaran (tunai di kasir, cicilan piutang, dll). Satu penjualan bisa banyak pembayaran.
CREATE TABLE payments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sale_id     uuid NOT NULL,
  customer_id uuid,
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  method      text NOT NULL CHECK (method IN ('cash','transfer','qris','other')),
  paid_at     timestamptz NOT NULL DEFAULT now(),
  received_by uuid,
  note        text,
  device_id   text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id)     REFERENCES sales (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, received_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX idx_payments_sale     ON payments (tenant_id, sale_id);
CREATE INDEX idx_payments_customer ON payments (tenant_id, customer_id);

-- ---------------------------------------------------------------------
-- Pembelian ke supplier
-- ---------------------------------------------------------------------
CREATE TABLE purchases (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  po_no        text NOT NULL,
  supplier_id  uuid NOT NULL,
  warehouse_id uuid NOT NULL,
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','ordered','received','cancelled')),
  order_date   date NOT NULL DEFAULT current_date,
  received_at  timestamptz,
  due_date     date,
  total        numeric(18,2) NOT NULL DEFAULT 0,
  note         text,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, po_no),
  FOREIGN KEY (tenant_id, supplier_id)  REFERENCES suppliers (tenant_id, id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by)   REFERENCES users (tenant_id, id)
);

CREATE TABLE purchase_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  purchase_id     uuid NOT NULL,
  product_id      uuid NOT NULL,
  product_unit_id uuid NOT NULL,
  qty             numeric(18,4) NOT NULL CHECK (qty > 0),
  qty_base        numeric(18,4) NOT NULL CHECK (qty_base > 0),
  unit_cost       numeric(18,2) NOT NULL CHECK (unit_cost >= 0),
  line_total      numeric(18,2) NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, purchase_id)     REFERENCES purchases (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id)      REFERENCES products (tenant_id, id),
  FOREIGN KEY (tenant_id, product_unit_id) REFERENCES product_units (tenant_id, id)
);
CREATE INDEX idx_purchase_items_purchase ON purchase_items (tenant_id, purchase_id);

CREATE TABLE purchase_payments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  purchase_id uuid NOT NULL,
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  method      text NOT NULL CHECK (method IN ('cash','transfer','qris','other')),
  paid_at     timestamptz NOT NULL DEFAULT now(),
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, purchase_id) REFERENCES purchases (tenant_id, id)
);

-- ---------------------------------------------------------------------
-- Stok: log pergerakan (append-only). Saldo stok dihitung dari sini.
-- quantity_base: positif = masuk, negatif = keluar (satuan dasar)
-- ---------------------------------------------------------------------
CREATE TABLE stock_movements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  warehouse_id  uuid NOT NULL,
  product_id    uuid NOT NULL,
  quantity_base numeric(18,4) NOT NULL CHECK (quantity_base <> 0),
  movement_type text NOT NULL CHECK (movement_type IN
                  ('opening','purchase_in','sale_out','return_in','return_out',
                   'transfer_in','transfer_out','adjustment','opname','void_reversal')),
  ref_type      text,                            -- 'sale', 'purchase', ...
  ref_id        uuid,
  unit_cost     numeric(18,4),
  note          text,
  created_by    uuid,
  device_id     text,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, warehouse_id) REFERENCES warehouses (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id)   REFERENCES products (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by)   REFERENCES users (tenant_id, id)
);
CREATE INDEX idx_stock_mov_product ON stock_movements (tenant_id, product_id, warehouse_id);
CREATE INDEX idx_stock_mov_time    ON stock_movements (tenant_id, occurred_at DESC);
CREATE INDEX idx_stock_mov_ref     ON stock_movements (tenant_id, ref_type, ref_id);

-- ---------------------------------------------------------------------
-- Audit log (siapa ubah apa)
-- ---------------------------------------------------------------------
CREATE TABLE audit_logs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    uuid,
  action     text NOT NULL,                      -- 'price.update', 'sale.void', ...
  entity     text NOT NULL,
  entity_id  uuid,
  old_data   jsonb,
  new_data   jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_time ON audit_logs (tenant_id, created_at DESC);

-- ---------------------------------------------------------------------
-- RLS otomatis untuk semua tabel ber-tenant_id + trigger updated_at
-- ---------------------------------------------------------------------
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id'
      AND t.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r.table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id = current_tenant())
         WITH CHECK (tenant_id = current_tenant())', r.table_name);
  END LOOP;

  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'updated_at'
      AND t.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format(
      'CREATE TRIGGER trg_updated_at BEFORE UPDATE ON %I
         FOR EACH ROW EXECUTE FUNCTION set_updated_at()', r.table_name);
  END LOOP;
END $$;

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_self ON tenants USING (id = current_tenant());

-- ---------------------------------------------------------------------
-- View laporan (security_invoker = ikut RLS si pemanggil)
-- ---------------------------------------------------------------------
CREATE VIEW v_stock_balance WITH (security_invoker = true) AS
SELECT tenant_id, warehouse_id, product_id, sum(quantity_base) AS qty_base
FROM stock_movements
GROUP BY tenant_id, warehouse_id, product_id;

CREATE VIEW v_receivables WITH (security_invoker = true) AS
SELECT s.tenant_id, s.id AS sale_id, s.invoice_no, s.customer_id, s.sold_at, s.due_date,
       s.total,
       coalesce(p.paid, 0)           AS paid,
       s.total - coalesce(p.paid, 0) AS outstanding
FROM sales s
LEFT JOIN (SELECT tenant_id, sale_id, sum(amount) AS paid
           FROM payments GROUP BY tenant_id, sale_id) p
       ON p.tenant_id = s.tenant_id AND p.sale_id = s.id
WHERE s.status = 'completed' AND s.total - coalesce(p.paid, 0) > 0;

CREATE VIEW v_payables WITH (security_invoker = true) AS
SELECT pu.tenant_id, pu.id AS purchase_id, pu.po_no, pu.supplier_id, pu.order_date, pu.due_date,
       pu.total,
       coalesce(p.paid, 0)            AS paid,
       pu.total - coalesce(p.paid, 0) AS outstanding
FROM purchases pu
LEFT JOIN (SELECT tenant_id, purchase_id, sum(amount) AS paid
           FROM purchase_payments GROUP BY tenant_id, purchase_id) p
       ON p.tenant_id = pu.tenant_id AND p.purchase_id = pu.id
WHERE pu.status = 'received' AND pu.total - coalesce(p.paid, 0) > 0;

-- ---------------------------------------------------------------------
-- Fungsi onboarding & login
-- ---------------------------------------------------------------------
-- Cari tenant dari slug/subdomain SEBELUM tenant diketahui (jalan sebagai owner, tembus RLS).
CREATE FUNCTION tenant_id_by_slug(p_slug text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM tenants WHERE slug = p_slug AND status IN ('trial','active')
$$;
REVOKE ALL ON FUNCTION tenant_id_by_slug(text) FROM PUBLIC;

-- Isi data awal untuk toko baru (dipanggil oleh admin saat onboarding).
CREATE FUNCTION seed_tenant_defaults(p_tenant uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO warehouses (tenant_id, code, name, is_default)
  VALUES (p_tenant, 'UTAMA', 'Gudang Utama', true);

  INSERT INTO price_tiers (tenant_id, code, name, is_default) VALUES
    (p_tenant, 'ECER',       'Eceran',     true),
    (p_tenant, 'GROSIR',     'Grosir',     false),
    (p_tenant, 'KONTRAKTOR', 'Kontraktor', false);

  INSERT INTO units (tenant_id, code, name) VALUES
    (p_tenant, 'pcs',    'Pcs'),      (p_tenant, 'sak',   'Sak'),
    (p_tenant, 'kg',     'Kilogram'), (p_tenant, 'ton',   'Ton'),
    (p_tenant, 'm',      'Meter'),    (p_tenant, 'roll',  'Roll'),
    (p_tenant, 'dus',    'Dus'),      (p_tenant, 'batang','Batang'),
    (p_tenant, 'lembar', 'Lembar'),   (p_tenant, 'kaleng','Kaleng'),
    (p_tenant, 'liter',  'Liter'),    (p_tenant, 'm3',    'Meter kubik');
END $$;

-- ---------------------------------------------------------------------
-- Hak akses role aplikasi
-- ---------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
REVOKE INSERT, DELETE ON tenants FROM app_user;                 -- tenant dibuat oleh admin platform
REVOKE UPDATE, DELETE ON stock_movements, audit_logs FROM app_user;  -- append-only
GRANT EXECUTE ON FUNCTION tenant_id_by_slug(text) TO app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;
