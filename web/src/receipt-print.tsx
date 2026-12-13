export function ReceiptPrintBrand() {
  return (
    <header className="receipt-print-only receipt-print-brand">
      <b>TOKO MATERIAL DEMO</b>
      <span>Jl. Contoh Niaga No. 10, Jakarta</span>
      <span>Tel. 021-5555-0100</span>
    </header>
  );
}

export function ReceiptPrintFooter() {
  return (
    <footer className="receipt-print-only receipt-print-footer">
      <b>Terima kasih telah berbelanja.</b>
      <span>Simpan struk ini sebagai bukti transaksi.</span>
    </footer>
  );
}
