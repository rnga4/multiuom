# PRD multi-uom (draft)

## Masalah
Toko material menjual barang dalam banyak satuan (sak/kg, roll/meter) dengan harga
beda per jenis pembeli; stok dan piutang sulit dilacak manual.

## Pengguna
owner, admin, kasir, gudang (per toko; tiap toko data terpisah)

## Scope MVP
1. Produk multi-satuan + harga Eceran/Grosir/Kontraktor + harga per jumlah
2. Penjualan tunai dan tempo, void, limit piutang
3. Stok per gudang dari log pergerakan
4. Pembelian supplier + hutang
5. Kasir PWA yang tetap jalan saat offline

## Asumsi (perlu dikonfirmasi pemilik)
- Satu gudang default untuk penjualan
- Pembeli umum wajib lunas
- Stok tidak boleh minus
- Paket basic/pro/business: fitur per paket belum ditentukan
