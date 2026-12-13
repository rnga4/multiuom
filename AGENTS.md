# multi-uom
POS + inventory toko material: multi-tenant, multi-satuan, harga bertingkat.
Baca juga: docs/prd.md, docs/erd.md, db/init/*.sql

## Stack
- Node 22, TypeScript strict (tanpa `any`), npm workspaces
- app/: Fastify, Kysely, zod, @fastify/jwt, argon2
- shared/: konversi satuan + harga (dipakai server dan kasir)
- PostgreSQL 17 (RLS), Redis 7, Docker Compose
- Rencana web/: React + Vite PWA + Dexie; job queue BullMQ

## Perintah
    docker compose up -d
    npm run dev -w app          # port dari PORT di .env (8113)
    npm run typecheck -w app
    npm test -w shared

## Aturan wajib
- Query data toko hanya lewat withTenant(); app konek sebagai app_user
- Harga, konversi, total dihitung server dari DB; pakai package shared
- Uang/qty: string desimal atau bigint, bukan float
- Transaksi tidak dihapus: void + void_reversal; stock_movements append-only
- db/init hanya jalan saat volume kosong. Perubahan schema = file baru bernomor,
  apply manual ke DB berjalan. Jangan `docker compose down -v` tanpa izin
- Jangan baca keluar atau commit .env
- Perubahan diberikan sebagai blok heredoc kecil, satu per satu

## Status
Selesai: schema + hardening, login, produk (list/create), shared, penjualan + void + stok
Belum: pelanggan, pembayaran cicilan, pembelian, penyesuaian stok, logout/revoke token,
kasir PWA, test integrasi, Dockerfile app
002_seed_dev.sql = data demo, hapus sebelum produksi
