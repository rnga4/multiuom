# ERD multi-uom (MVP)

Semua tabel (kecuali `tenants`) punya kolom `tenant_id` yang tidak digambar supaya diagram tetap terbaca.
Buka file ini di VS Code (ekstensi Mermaid) atau GitHub untuk melihat diagramnya.

```mermaid
erDiagram
    tenants ||--o{ users : "punya"
    tenants ||--o{ warehouses : "punya"

    categories ||--o{ products : "kategori"
    units ||--o{ products : "satuan dasar"
    products ||--|{ product_units : "multi satuan"
    units ||--o{ product_units : ""
    product_units ||--o{ product_prices : "harga"
    price_tiers ||--o{ product_prices : "tingkat harga"
    price_tiers ||--o{ customers : "default"

    customers ||--o{ sales : "beli"
    warehouses ||--o{ sales : "dari gudang"
    users ||--o{ sales : "kasir"
    sales ||--|{ sale_items : "isi"
    products ||--o{ sale_items : ""
    product_units ||--o{ sale_items : "satuan jual"
    sales ||--o{ payments : "bayar / cicil"

    suppliers ||--o{ purchases : "pasok"
    warehouses ||--o{ purchases : "masuk ke"
    purchases ||--|{ purchase_items : "isi"
    products ||--o{ purchase_items : ""
    purchases ||--o{ purchase_payments : "bayar hutang"

    products ||--o{ stock_movements : "log stok"
    warehouses ||--o{ stock_movements : ""
    products ||--o{ stock_balances : "proyeksi saldo"
    warehouses ||--o{ stock_balances : ""

    products {
        uuid id PK
        text sku
        text name
        uuid base_unit_id FK
        numeric min_stock
        numeric cost_price
    }
    product_units {
        uuid id PK
        uuid product_id FK
        uuid unit_id FK
        numeric conversion "berapa satuan dasar per 1 satuan ini"
        text barcode
    }
    product_prices {
        uuid product_unit_id FK
        uuid price_tier_id FK
        numeric min_qty "harga bertingkat per jumlah"
        numeric price
    }
    sale_items {
        uuid sale_id FK
        uuid product_unit_id FK
        numeric qty "dalam satuan yang dipilih"
        numeric qty_base "dalam satuan dasar"
        numeric unit_price
    }
    stock_movements {
        uuid id PK
        uuid product_id FK
        uuid warehouse_id FK
        numeric quantity_base "+ masuk / - keluar"
        text movement_type
        text ref_type
        uuid ref_id
    }
    stock_balances {
        uuid tenant_id PK
        uuid warehouse_id PK
        uuid product_id PK
        numeric qty_base "saldo terproyeksi dari ledger"
    }
```

## Cara hitung penting

- **Sumber kebenaran stok** = `stock_movements` append-only. Trigger memproyeksikan setiap mutasi secara atomik ke `stock_balances`; view `v_stock_balance` membaca proyeksi untuk query cepat.
- **Jual 3 sak semen** → `sale_items.qty = 3`, `qty_base = 3 x 40 = 120`, lalu 1 baris `stock_movements` dengan `quantity_base = -120`.
- **Piutang** = `sales.total - SUM(payments.amount)` (view `v_receivables`).
- **Hutang supplier** = `purchases.total - SUM(purchase_payments.amount)` (view `v_payables`).
- **Harga berlaku** = baris `product_prices` dengan `min_qty` terbesar yang `<= qty`, untuk tingkat harga pelanggan.
- **Void transaksi** = jangan hapus; ubah `sales.status = 'void'` dan buat `stock_movements` kebalikannya (`void_reversal`).

## Aturan wajib di backend

Di awal setiap transaksi database, set tenant aktif:

```sql
SELECT set_config('app.tenant_id', '<uuid-tenant>', true);
```

Tanpa ini, role `app_user` tidak akan melihat data apa pun (aman by default).
Login: cari tenant dulu lewat `SELECT tenant_id_by_slug('demo');`, baru set `app.tenant_id`, baru query `users`.
