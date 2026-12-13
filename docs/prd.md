# PRD multi-uom

## Masalah
Toko material menjual barang dalam banyak satuan (sak/kg, roll/meter) dengan harga
beda per jenis pembeli; stok dan piutang sulit dilacak manual.

## Pengguna
owner, admin, kasir, gudang (per toko; tiap toko data terpisah)

## Fitur & Alur Saat Ini
1. Produk multi-satuan + harga Eceran/Grosir/Kontraktor + harga per jumlah (`min_qty`)
2. Kasir cepat dengan katalog default Top 10 produk terlaris, satuan *expandable*, pintasan keyboard (`F2`, `Enter`), validasi stok & limit kredit, serta struk salin/cetak
3. Penjualan tunai dan tempo, void + pembalikan stok, limit piutang, penerimaan cicilan / pelunasan, serta daftar piutang berfilter dan berhalaman dengan ringkasan umur tagihan dari server
4. Riwayat transaksi, stok per gudang (`GET /stock?warehouseId=...`) dari proyeksi `stock_balances` yang diperbarui atomik dari ledger `stock_movements` append-only. Daftar stok mendukung pencarian dan filter server-side, pagination, ekspor CSV seluruh hasil filter, penyesuaian stok masuk/keluar, serta transfer stok antar-gudang (`POST /stock/transfers`)
5. Master gudang (`GET/POST /warehouses`, `PATCH /warehouses/:id/default` + tab UI Master Gudang) dan pembelian supplier + hutang usaha, daftar hutang berhalaman, cicilan hutang, serta void pembelian

## Rencana Pengembangan Berikutnya
1. **Penyempurnaan Multi-Warehouse**: Pemilihan gudang pada transaksi penjualan dan pembelian di UI
2. **Kasir PWA Offline**: Penyimpanan lokal dan sinkronisasi antrean transaksi saat koneksi terputus

## Asumsi & Kebijakan Bisnis
- Pembeli umum wajib lunas (tidak berpiutang)
- Stok tidak boleh minus pada transaksi penjualan normal
- Paket basic/pro/business: fitur per paket belum ditentukan
