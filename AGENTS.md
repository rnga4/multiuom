# multi-uom
POS + inventory toko material: multi-tenant, multi-satuan, harga bertingkat.
Baca juga: docs/prd.md, docs/erd.md, db/init/*.sql

## Stack
- Node 22, TypeScript strict (tanpa `any`), npm workspaces
- app/: Fastify, Kysely, zod, @fastify/jwt, argon2
- shared/: konversi satuan + harga (dipakai server dan kasir)
- PostgreSQL 17 (RLS), Redis 7, Docker Compose
- web/: React + Vite (UI kasir). PWA/Dexie (offline) belum
- Job queue BullMQ belum

## Perintah
    docker compose up -d                          # db, redis, app (UI + API :8113), adminer
    docker compose up -d --build app              # setelah ubah kode app/ atau web/
    npm run dev -w app                            # API hot-reload di host (hentikan container app dulu)
    npm run dev -w web                            # UI dev di :5173, proxy ke :8113
    npm run typecheck -w app
    npm test -w app                               # uang + alur jual/void (butuh DB dev nyala)
    npm test -w shared
    PW=... npm run create-user -w app -- demo <email> "<nama>"   # owner tambahan
    PW=... ./scripts/create-tenant.sh <slug> "<nama toko>" <email> "<nama owner>"  # toko baru + owner
    ./scripts/backup.sh                           # pg_dump -> backups/ (cron 03:30, simpan 14)

## Aturan wajib
- Query data toko hanya lewat withTenant(); app konek sebagai app_user
- Harga, konversi, total dihitung server dari DB; pakai package shared (qty < 1 pakai harga min_qty 1)
- Uang/qty: string desimal atau bigint, bukan float
- Transaksi tidak dihapus: void + void_reversal; stock_movements append-only
- Stok dibaca dari stock_balances; trigger memproyeksikan setiap insert ledger secara atomik. Jangan tulis saldo langsung.
- db/init hanya jalan saat volume kosong. Perubahan schema = file baru bernomor,
  apply manual ke DB berjalan. Jangan `docker compose down -v` tanpa izin
- Jangan baca keluar atau commit .env
- Perubahan diberikan sebagai blok heredoc kecil, satu per satu

## Status
Selesai: schema + hardening, login, produk, shared, penjualan + void, stok masuk/penyesuaian,
pelanggan, cicilan piutang, user (owner/admin/kasir/gudang), ubah harga (PATCH /products/:id/prices),
riwayat transaksi + cari nota (GET /sales), UI kasir (Top 10 terlaris, expand satuan, sticky total/bayar,
salin & cetak struk), penyempurnaan UI riwayat + piutang + stok, pembelian supplier (POST /purchases +
stok masuk + harga pokok terakhir, /suppliers, /payables, cicilan hutang, void pembelian),
multi-warehouse (GET/POST /warehouses, PATCH /warehouses/:id, PATCH /warehouses/:id/default,
POST /stock/transfers, filter gudang di GET /stock & penyesuaian stok, UI filter gudang,
transfer antar-gudang, tab Master Gudang + edit/nonaktifkan gudang, sinkronisasi klik baris ke kedua form,
konversi satuan di tabel stok, toggle +/- penyesuaian, cek sisa stok gudang asal,
pemilihan gudang di form penjualan/pembelian UI + backend, & riwayat mutasi / kartu stok GET /stock/movements + UI),
proyeksi saldo stok `stock_balances` dari ledger append-only + query saldo teroptimasi, indeks trigram pencarian,
dashboard owner (GET /dashboard/summary + tab Dashboard owner),
Dockerfile app, backup harian (cron 03:30, simpan 14 file), buat toko baru + owner via
scripts/create-tenant.sh (tenant tidak bisa dibuat lewat API).
UI responsif mobile kasir (menu hamburger, katalog disembunyikan sampai pencarian, footer checkout
tidak menutupi konten), toast Sonner untuk feedback transaksi/keranjang/struk, dan getar singkat
melalui Vibration API bila browser mendukung.
Belum: PWA offline (Dexie), sinkronisasi transaksi offline, dan job queue BullMQ.
Logout mencabut refresh token (users.token_version, db/init/005); access token mati sendiri <= 15 menit.
db/seed/dev.sql = data demo, jalankan manual ke DB dev saja (tidak auto-run).
