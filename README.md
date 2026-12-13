# multi-uom

Aplikasi POS dan inventori untuk toko material. Mendukung banyak toko (tenant), produk dengan banyak satuan, harga bertingkat, beberapa gudang, penjualan, pembelian, stok, dan piutang.

## Fitur

- Kasir untuk penjualan tunai dan tempo, pencarian nama/SKU/barcode, harga sesuai satuan dan tingkat pelanggan, serta struk salin/cetak.
- Katalog produk multi-satuan dan harga berdasarkan tier pelanggan serta jumlah minimum.
- Stok masuk, penyesuaian, kartu stok, dan transfer antar-gudang.
- Pembelian supplier, hutang usaha, cicilan, dan pembatalan transaksi dengan void.
- Riwayat transaksi, dashboard owner, pelanggan, dan pengelolaan user berdasarkan peran.
- UI kasir responsif untuk ponsel, notifikasi toast, dan getar singkat pada browser yang mendukungnya.

## Teknologi

- Node.js 22, TypeScript strict, npm workspaces
- API: Fastify, Kysely, Zod, JWT, Argon2
- UI: React, Vite, Sonner
- Data: PostgreSQL 17 dengan Row-Level Security (RLS), Redis 7
- Pengembangan lokal melalui Docker Compose

## Menjalankan secara lokal

Prasyarat: Node.js 22, npm, dan Docker Compose.

1. Salin `.env.example` menjadi `.env`, lalu isi `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, dan `JWT_SECRET` dengan nilai lokal yang kuat.

   ```sh
   cp .env.example .env
   ```

2. Pasang dependency dan jalankan layanan:

   ```sh
   npm install
   docker compose up -d --build
   ```

3. Buka aplikasi di [http://localhost:8113](http://localhost:8113). API dan UI disajikan oleh layanan `app`.

Database dapat diakses hanya dari mesin lokal pada port `5432` secara default. Untuk Adminer, jalankan `docker compose --profile tools up -d adminer`, lalu buka [http://localhost:8110](http://localhost:8110).

> Script `db/init/*.sql` hanya dijalankan otomatis saat volume database masih kosong. Jangan menghapus volume database untuk menerapkan perubahan schema. Migration baru harus diberi nomor dan diterapkan manual ke database yang sudah berjalan.

## Pengembangan

```sh
npm run dev -w app       # API hot reload di host; hentikan container app terlebih dahulu
npm run dev -w web       # Vite di http://localhost:5173, proxy API ke :8113
npm run typecheck -w app
npm run build -w web
npm test -w shared
npm test -w app          # memerlukan database development aktif
```

Setelah perubahan `app/` atau `web/` yang ingin dijalankan melalui Docker:

```sh
docker compose up -d --build app
```

Data demo tersedia di `db/seed/dev.sql` dan hanya dijalankan manual pada database development; seed tidak berjalan otomatis.

## Membuat user dan toko

Tambahkan owner ke tenant yang sudah ada:

```sh
PW='<password>' npm run create-user -w app -- demo <email> "<nama>"
```

Buat tenant beserta owner pertamanya:

```sh
PW='<password>' ./scripts/create-tenant.sh <slug> "<nama toko>" <email> "<nama owner>"
```

Tenant baru dibuat melalui script operasional ini, bukan melalui API.

## Backup

Jalankan `./scripts/backup.sh` untuk membuat dump PostgreSQL terkompresi di `backups/`. Penjadwalan harian pukul 03:30 dan retensi 14 file dikonfigurasi di luar proses aplikasi.

## Dokumen proyek

- [PRD](docs/prd.md): kebutuhan produk dan aturan bisnis.
- [ERD](docs/erd.md): relasi dan model data.
- [AGENTS.md](AGENTS.md): instruksi kerja, aturan keamanan data, dan status implementasi.

## Prinsip data penting

- Semua query data tenant harus melalui `withTenant()` dan koneksi aplikasi menggunakan role `app_user`.
- Perhitungan uang, kuantitas, konversi, dan harga dilakukan server; gunakan package `shared` untuk logika satuan dan harga.
- Nilai uang/kuantitas disimpan sebagai desimal string atau `bigint`, bukan float.
- Transaksi tidak dihapus. Gunakan void dan reversal; `stock_movements` bersifat append-only.
- Baca saldo stok dari `stock_balances`; trigger menjaga proyeksi ini tetap atomik terhadap setiap insert ke ledger.
- Jangan commit `.env` atau data rahasia.
