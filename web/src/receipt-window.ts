import { rupiah } from "./lib";
import type { ReceiptPaperWidth } from "./printing";

export interface SaleReceipt {
  invoiceNo: string;
  total: string;
  subtotal: string;
  discount: string;
  received: string;
  change: string;
  outstanding: string;
  methodLabel: string;
  customerName?: string;
  printedAt: string;
  lines: { name: string; unit: string; qty: string; unitPrice: string; total: string }[];
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      default: return "&#39;";
    }
  });
}

export function openReceiptTab(): Window | null {
  try {
    const tab = window.open("", "_blank");
    if (!tab) return null;
    tab.document.open();
    tab.document.write(`<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Struk transaksi</title></head><body style="font:16px system-ui;padding:24px">Memproses transaksi…</body></html>`);
    tab.document.close();
    tab.opener = null;
    return tab;
  } catch {
    return null;
  }
}

export function showReceiptTab(tab: Window, sale: SaleReceipt, initialWidth: ReceiptPaperWidth): void {
  const lineMarkup = sale.lines.map((line) => `
    <article class="item">
      <div><strong>${escapeHtml(line.name)}</strong><small>${escapeHtml(line.qty)} ${escapeHtml(line.unit)} × ${escapeHtml(rupiah(line.unitPrice))}</small></div>
      <span>${escapeHtml(rupiah(line.total))}</span>
    </article>`).join("");
  const discountMarkup = Number(sale.discount) > 0
    ? `<div class="summary-row"><span>Diskon</span><span>−${escapeHtml(rupiah(sale.discount))}</span></div>`
    : "";
  const changeMarkup = Number(sale.change) > 0
    ? `<div class="summary-row"><span>Kembali</span><span>${escapeHtml(rupiah(sale.change))}</span></div>`
    : "";
  const outstandingMarkup = Number(sale.outstanding) > 0
    ? `<div class="summary-row"><span>Piutang</span><span>${escapeHtml(rupiah(sale.outstanding))}</span></div>`
    : "";
  const customerMarkup = sale.customerName
    ? `<div class="meta-row"><span>Pelanggan</span><strong>${escapeHtml(sale.customerName)}</strong></div>`
    : "";

  tab.document.open();
  tab.document.write(`<!doctype html>
<html lang="id" data-paper-width="${initialWidth}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Struk ${escapeHtml(sale.invoiceNo)}</title>
  <style id="page-size">@page { size: ${initialWidth}mm auto; margin: 3mm; }</style>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; color: #161b22; background: #f3f5f8; font: 15px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
    .toolbar { position: sticky; top: 0; z-index: 1; display: flex; justify-content: center; align-items: center; gap: 10px; padding: 12px; background: #fff; border-bottom: 1px solid #d0d7de; }
    .toolbar label { display: flex; align-items: center; gap: 6px; color: #57606a; font-size: 13px; }
    select, button { min-height: 42px; padding: 8px 12px; border: 1px solid #d0d7de; border-radius: 8px; background: #fff; color: #161b22; font: inherit; }
    button { border-color: #0f5c4c; background: #0f5c4c; color: #fff; font-weight: 650; cursor: pointer; }
    .receipt { width: min(calc(100% - 32px), 480px); margin: 24px auto; padding: 24px; border: 1px solid #d0d7de; border-radius: 12px; background: #fff; box-shadow: 0 8px 28px rgba(16,24,40,.08); }
    .brand { padding-bottom: 14px; border-bottom: 1px dashed #aeb8c2; text-align: center; }
    .brand h1 { margin: 0; font-size: 20px; letter-spacing: .04em; }
    .brand p, .meta { margin: 4px 0 0; color: #57606a; font-size: 12px; }
    .meta { display: grid; gap: 4px; margin: 14px 0; }
    .meta-row, .summary-row { display: flex; justify-content: space-between; gap: 12px; }
    .meta-row strong { text-align: right; overflow-wrap: anywhere; }
    .items { display: grid; gap: 12px; padding: 12px 0; border-top: 1px solid #e5e9ed; border-bottom: 1px solid #e5e9ed; }
    .item { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,45%); align-items: start; gap: 10px; }
    .item > div { min-width: 0; }
    .item strong { display: block; overflow-wrap: anywhere; }
    .item small { display: block; margin-top: 2px; color: #57606a; font-size: 12px; }
    .item > span, .summary-row > span:last-child { min-width: 0; text-align: right; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
    .summary { display: grid; gap: 7px; padding-top: 12px; }
    .total { margin-top: 3px; padding-top: 9px; border-top: 1px dashed #aeb8c2; font-size: 18px; font-weight: 750; }
    .thanks { margin: 18px 0 0; padding-top: 12px; border-top: 1px dashed #aeb8c2; text-align: center; font-size: 12px; }
    @media print {
      body { background: #fff; font-size: 9pt; }
      .toolbar { display: none; }
      .receipt { width: 72mm; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; }
      html[data-paper-width="58"] .receipt { width: 50mm; }
      .brand h1 { font-size: 12pt; }
      .item, .summary-row { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <nav class="toolbar" aria-label="Aksi struk">
    <label>Kertas <select id="paper-width" aria-label="Lebar kertas">
      <option value="58"${initialWidth === "58" ? " selected" : ""}>58 mm</option>
      <option value="80"${initialWidth === "80" ? " selected" : ""}>80 mm</option>
    </select></label>
    <button id="print-receipt" type="button">Cetak struk</button>
  </nav>
  <main class="receipt">
    <header class="brand"><h1>TOKO MATERIAL</h1><p>Struk penjualan</p></header>
    <section class="meta">
      <div class="meta-row"><span>No. nota</span><strong>${escapeHtml(sale.invoiceNo)}</strong></div>
      <div class="meta-row"><span>Waktu</span><strong>${escapeHtml(sale.printedAt)}</strong></div>
      <div class="meta-row"><span>Metode</span><strong>${escapeHtml(sale.methodLabel)}</strong></div>
      ${customerMarkup}
    </section>
    <section class="items" aria-label="Rincian barang">${lineMarkup}</section>
    <section class="summary" aria-label="Ringkasan pembayaran">
      <div class="summary-row"><span>Subtotal</span><span>${escapeHtml(rupiah(sale.subtotal))}</span></div>
      ${discountMarkup}
      <div class="summary-row total"><strong>Total</strong><strong>${escapeHtml(rupiah(sale.total))}</strong></div>
      <div class="summary-row"><span>Diterima</span><span>${escapeHtml(rupiah(sale.received))}</span></div>
      ${changeMarkup}${outstandingMarkup}
    </section>
    <p class="thanks">Terima kasih telah berbelanja.</p>
  </main>
</body>
</html>`);
  tab.document.close();

  const select = tab.document.getElementById("paper-width") as HTMLSelectElement | null;
  const pageSize = tab.document.getElementById("page-size");
  select?.addEventListener("change", () => {
    if (!pageSize) return;
    const width = select.value === "58" ? "58" : "80";
    tab.document.documentElement.dataset.paperWidth = width;
    pageSize.textContent = `@page { size: ${width}mm auto; margin: 3mm; }`;
    try {
      tab.localStorage.setItem("multi-uom.receipt-paper-width", width);
    } catch {
      // Keep the selected paper width for this tab even if storage is unavailable.
    }
  });
  tab.document.getElementById("print-receipt")?.addEventListener("click", () => tab.print());
}
