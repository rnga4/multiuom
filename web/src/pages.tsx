import { type FormEvent, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { notifyError, notifySuccess } from "./feedback";
import { ReasonDialog } from "./confirm-dialog";
import { getReceiptPaperWidth, printReceipt, saveReceiptPaperWidth, type ReceiptPaperWidth } from "./printing";
import { ReceiptPrintBrand, ReceiptPrintFooter } from "./receipt-print";
import { rupiah, tanggal, type Me, type Product, type Receivable, type ReceivablesResponse, type SaleDetail, type SaleRow, type StockLocation, type StockRow, type Tier, type User, type UserForm, type Customer, type CustomerForm, type ProductForm, type ProductUnitForm } from "./lib";

function paymentMethodName(method: string): string {
  const labels: Record<string, string> = { cash: "Tunai", transfer: "Transfer", qris: "QRIS", other: "Lainnya" };
  return labels[method] ?? method;
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

type ReceivableFilter = "all" | "not-due" | "due-today" | "overdue" | "no-date";

// ---------- Riwayat + cetak ulang + void ----------
export function Riwayat({ me }: { me: Me }) {
  const [q, setQ] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [saleStatus, setSaleStatus] = useState<"all" | "completed" | "void">("all");
  const [rows, setRows] = useState<SaleRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);
  const [loadingRows, setLoadingRows] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [detail, setDetail] = useState<SaleDetail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const receiptRef = useRef<HTMLDivElement | null>(null);
  const [receiptPaperWidth, setReceiptPaperWidth] = useState<ReceiptPaperWidth>(getReceiptPaperWidth);
  const [voidReason, setVoidReason] = useState("");
  const [voidDialogOpen, setVoidDialogOpen] = useState(false);
  const requestId = useRef(0);
  const pageSize = 50;

  useEffect(() => {
    const currentRequest = ++requestId.current;
    const params = new URLSearchParams({ q, status: saleStatus, limit: String(pageSize), offset: "0" });
    if (dateFrom) params.set("from", dateFrom);
    if (dateTo) params.set("to", dateTo);
    setRows([]);
    setDetail(null);
    setSelectedSaleId(null);
    setHasMore(false);
    setLoadingMore(false);
    setError("");
    setLoadingRows(true);
    const timer = setTimeout(() => {
      api<SaleRow[]>(`/sales?${params.toString()}`)
        .then((result) => {
          if (currentRequest !== requestId.current) return;
          setRows(result);
          setHasMore(result.length === pageSize);
        })
        .catch((err) => {
          if (currentRequest === requestId.current) setError((err as Error).message);
        })
        .finally(() => {
          if (currentRequest === requestId.current) setLoadingRows(false);
        });
    }, 180);
    return () => clearTimeout(timer);
  }, [q, dateFrom, dateTo, saleStatus]);

  async function loadMoreSales() {
    if (loadingMore || !hasMore) return;
    const currentRequest = requestId.current;
    setLoadingMore(true);
    const params = new URLSearchParams({ q, status: saleStatus, limit: String(pageSize), offset: String(rows.length) });
    if (dateFrom) params.set("from", dateFrom);
    if (dateTo) params.set("to", dateTo);
    try {
      const nextRows = await api<SaleRow[]>(`/sales?${params.toString()}`);
      if (currentRequest !== requestId.current) return;
      setRows((previous) => [...previous, ...nextRows]);
      setHasMore(nextRows.length === pageSize);
    } catch (err) {
      if (currentRequest === requestId.current) setError((err as Error).message);
    } finally {
      if (currentRequest === requestId.current) setLoadingMore(false);
    }
  }

  async function load(id: string, showFeedback = true) {
    setSelectedSaleId(id);
    setBusy(true);
    setError("");
    try {
      setDetail(await api<SaleDetail>(`/sales/${id}`));
      if (showFeedback) notifySuccess("Detail transaksi dibuka", id);
    } catch (err) {
      setSelectedSaleId(null);
      setError((err as Error).message);
      if (showFeedback) notifyError("Gagal membuka transaksi", err);
    } finally {
      setBusy(false);
    }
  }

  async function voidSale() {
    if (!detail) return;
    const reason = voidReason.trim();
    if (!reason) return;
    setBusy(true);
    setError("");
    try {
      await api(`/sales/${detail.id}/void`, { method: "POST", body: JSON.stringify({ reason }) });
      setRows((prev) => prev.map((r) => (r.id === detail.id ? { ...r, status: "void" } : r)));
      notifySuccess("Transaksi dibatalkan", detail.invoiceNo);
      setVoidDialogOpen(false);
      setVoidReason("");
      await load(detail.id, false);
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal membatalkan transaksi", err);
    } finally {
      setBusy(false);
    }
  }

  const canVoid = me.role === "owner" || me.role === "admin";

  return (
    <div className="page sales-history-page">
      {error && <div className="error">{error}</div>}
      {voidDialogOpen && detail && <ReasonDialog title={`Void ${detail.invoiceNo}?`} description="Transaksi akan dibatalkan dan dicatat di riwayat." value={voidReason} onChange={setVoidReason} onCancel={() => setVoidDialogOpen(false)} onConfirm={() => void voidSale()} busy={busy} />}
      <section className="left">
        <input autoFocus placeholder="Cari nomor nota atau nama pelanggan" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="sales-filter-grid">
          <label>Dari tanggal<input type="date" value={dateFrom} max={dateTo || undefined} onChange={(event) => setDateFrom(event.target.value)} /></label>
          <label>Sampai tanggal<input type="date" value={dateTo} min={dateFrom || undefined} onChange={(event) => setDateTo(event.target.value)} /></label>
          <label>Status<select value={saleStatus} onChange={(event) => setSaleStatus(event.target.value as typeof saleStatus)}><option value="all">Semua transaksi</option><option value="completed">Selesai</option><option value="void">Void</option></select></label>
        </div>
        <table className="list">
          <thead>
            <tr>
              <th>Nota</th>
              <th>Waktu</th>
              <th>Pelanggan</th>
              <th className="num">Total</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.id}
                data-haptic
                tabIndex={0}
                aria-selected={selectedSaleId === r.id}
                className="sale-row"
                onClick={() => void load(r.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    void load(r.id);
                  }
                }}
              >
                <td>{r.invoiceNo}</td>
                <td>{tanggal(r.soldAt)}</td>
                <td>{r.customer ?? "umum"}</td>
                <td className="num">{rupiah(r.total)}</td>
                <td>{r.status === "void" ? <span className="tag-void">VOID</span> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="muted">{loadingRows ? "Memuat transaksi…" : "Tidak ada transaksi untuk filter ini."}</p>}
        {hasMore && <button type="button" className="master-load-more" disabled={loadingMore} onClick={() => void loadMoreSales()}>{loadingMore ? "Memuat…" : "Muat transaksi lainnya"}</button>}
      </section>

      <section className="right">
        {!detail && <p className="muted">Pilih transaksi untuk melihat struk.</p>}
        {detail && (
          <div className="receipt" ref={receiptRef}>
            <ReceiptPrintBrand />
            <h3>Struk</h3>
            <p className="muted">
              {detail.invoiceNo} · {tanggal(detail.soldAt)}
              {detail.status === "void" && " · VOID"}
            </p>
            {detail.customer && <p className="muted">Pelanggan: {detail.customer}</p>}
            {detail.items.map((l, i) => (
              <div className="rline receipt-item-row" key={i}>
                <span>
                  <b>{l.name}</b>
                  <small className="receipt-item-meta">
                    {l.qty} {l.unit} × {rupiah(l.unitPrice)}
                    {Number(l.discount) > 0 ? ` · diskon ${rupiah(l.discount)}` : ""}
                  </small>
                </span>
                <span>{rupiah(l.lineTotal)}</span>
              </div>
            ))}
            <div className="rline">
              <span>Subtotal</span>
              <span>{rupiah(detail.subtotal)}</span>
            </div>
            {Number(detail.discount) > 0 && (
              <div className="rline">
                <span>Diskon</span>
                <span>-{rupiah(detail.discount)}</span>
              </div>
            )}
            <div className="rline receipt-total">
              <b>Total</b>
              <b>{rupiah(detail.total)}</b>
            </div>
            {detail.payments.map((p, i) => (
              <div className="rline" key={i}>
                <span>Bayar ({paymentMethodName(p.method)})</span>
                <span>{rupiah(p.amount)}</span>
              </div>
            ))}
            {detail.dueDate && detail.status === "completed" && (
              <p className="muted">Jatuh tempo {detail.dueDate}</p>
            )}
            <ReceiptPrintFooter />
            <div className="receipt-actions print-controls">
              <label className="print-width-control">Kertas
                <select value={receiptPaperWidth} onChange={(event) => {
                  const width = event.target.value as ReceiptPaperWidth;
                  setReceiptPaperWidth(width);
                  saveReceiptPaperWidth(width);
                }}>
                  <option value="58">58 mm</option>
                  <option value="80">80 mm</option>
                </select>
              </label>
            <button
              type="button"
              onClick={() => {
                const lines = [
                  `STRUK ${detail.invoiceNo}`,
                  `Waktu: ${tanggal(detail.soldAt)}${detail.status === "void" ? " [VOID]" : ""}`,
                  ...(detail.customer ? [`Pelanggan: ${detail.customer}`] : []),
                  `Metode: ${detail.payments.map((payment) => paymentMethodName(payment.method)).join(", ") || "Belum dibayar"}`,
                  "---",
                  ...detail.items.map((l) => `${l.name}: ${l.qty} ${l.unit} x ${rupiah(l.unitPrice)}${Number(l.discount) > 0 ? ` (diskon ${rupiah(l.discount)})` : ""} = ${rupiah(l.lineTotal)}`),
                  "---",
                  `Subtotal: ${rupiah(detail.subtotal)}`,
                  ...(Number(detail.discount) > 0 ? [`Diskon: -${rupiah(detail.discount)}`] : []),
                  `Total: ${rupiah(detail.total)}`,
                  ...detail.payments.map((p) => `Bayar (${paymentMethodName(p.method)}): ${rupiah(p.amount)}`),
                  ...(detail.dueDate && detail.status === "completed" ? [`Jatuh tempo: ${detail.dueDate}`] : []),
                ];
                navigator.clipboard?.writeText(lines.join("\n"))
                  .then(() => notifySuccess("Struk berhasil disalin"))
                  .catch((err: unknown) => notifyError("Struk gagal disalin", err));
              }}
            >
              Salin Struk
            </button>
            <button onClick={() => { notifySuccess("Membuka pratinjau cetak"); printReceipt(receiptRef.current, receiptPaperWidth); }}>Cetak</button>
            {canVoid && detail.status === "completed" && (
              <button className="danger" disabled={busy} onClick={() => { setVoidReason(""); setVoidDialogOpen(true); }}>
                Void transaksi
              </button>
            )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

// ---------- Piutang + terima cicilan ----------
export function Piutang() {
  const [rows, setRows] = useState<Receivable[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [summary, setSummary] = useState<ReceivablesResponse["summary"]>({
    totalOutstanding: "0", notDueAmount: "0", notDueCount: "0",
    overdue1to30Amount: "0", overdue1to30Count: "0",
    overdue31to60Amount: "0", overdue31to60Count: "0",
    overdueOver60Amount: "0", overdueOver60Count: "0",
  });
  const [filter, setFilter] = useState<ReceivableFilter>("all");
  const [error, setError] = useState("");
  const [loadingRows, setLoadingRows] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [, setInfo] = useState("");
  const payIds = useRef<Record<string, string>>({});
  const requestId = useRef(0);
  const pageSize = 50;

  useEffect(() => {
    const currentRequest = ++requestId.current;
    const params = new URLSearchParams({ filter, limit: String(pageSize), offset: "0" });
    setRows([]);
    setTotalRows(0);
    setLoadingRows(true);
    setLoadingMore(false);
    setError("");
    api<ReceivablesResponse>(`/receivables?${params.toString()}`)
      .then((result) => {
        if (currentRequest !== requestId.current) return;
        setRows(result.items);
        setTotalRows(Number(result.total));
        setSummary(result.summary);
      })
      .catch((err) => {
        if (currentRequest === requestId.current) setError((err as Error).message);
      })
      .finally(() => {
        if (currentRequest === requestId.current) setLoadingRows(false);
      });
    return () => {
      if (currentRequest === requestId.current) requestId.current++;
    };
  }, [filter, reloadKey]);

  async function loadMore() {
    if (loadingMore || loadingRows || rows.length >= totalRows) return;
    const currentRequest = requestId.current;
    setLoadingMore(true);
    setError("");
    const params = new URLSearchParams({ filter, limit: String(pageSize), offset: String(rows.length) });
    try {
      const result = await api<ReceivablesResponse>(`/receivables?${params.toString()}`);
      if (currentRequest !== requestId.current) return;
      setRows((previous) => [...previous, ...result.items]);
      setTotalRows(Number(result.total));
      setSummary(result.summary);
    } catch (err) {
      if (currentRequest === requestId.current) {
        setError((err as Error).message);
        notifyError("Gagal memuat piutang berikutnya", err);
      }
    } finally {
      if (currentRequest === requestId.current) setLoadingMore(false);
    }
  }

  async function pay(r: Receivable, amount: string, method: string) {
    setError("");
    setInfo("");
    // id dibuat sekali per transaksi: retry karena jaringan tidak mencatat pembayaran dobel
    payIds.current[r.saleId] ??= crypto.randomUUID();
    try {
      await api(`/sales/${r.saleId}/payments`, {
        method: "POST",
        body: JSON.stringify({ id: payIds.current[r.saleId], amount: Number(amount), method }),
      });
      delete payIds.current[r.saleId];
      setInfo(`Pembayaran ${rupiah(amount)} untuk ${r.invoiceNo} tersimpan.`);
      notifySuccess("Pembayaran piutang tersimpan", `${r.invoiceNo} · ${rupiah(amount)}`);
      setReloadKey((key) => key + 1);
    } catch (err) {
      setError((err as Error).message);
      notifyError("Pembayaran piutang gagal", err);
    }
  }

  return (
    <div className="page single">
      <section className="left">
        <h3>
          Piutang <span className="muted">total {rupiah(summary.totalOutstanding)}</span>
        </h3>
        {error && <div className="error">{error}</div>}
        <div className="receivable-summary-grid">
          <div><span>Belum terlambat</span><b>{rupiah(summary.notDueAmount)}</b><small>{Number(summary.notDueCount)} tagihan</small></div>
          <div><span>Terlambat 1–30 hari</span><b>{rupiah(summary.overdue1to30Amount)}</b><small>{Number(summary.overdue1to30Count)} tagihan</small></div>
          <div><span>Terlambat 31–60 hari</span><b>{rupiah(summary.overdue31to60Amount)}</b><small>{Number(summary.overdue31to60Count)} tagihan</small></div>
          <div><span>Terlambat &gt;60 hari</span><b>{rupiah(summary.overdueOver60Amount)}</b><small>{Number(summary.overdueOver60Count)} tagihan</small></div>
        </div>
        <label className="receivable-filter">Tampilkan
          <select value={filter} onChange={(event) => setFilter(event.target.value as ReceivableFilter)}>
            <option value="all">Semua piutang</option>
            <option value="not-due">Belum jatuh tempo</option>
            <option value="due-today">Jatuh tempo hari ini</option>
            <option value="overdue">Terlambat</option>
            <option value="no-date">Tanpa tanggal jatuh tempo</option>
          </select>
        </label>
        {!rows.length && <p className="muted">{loadingRows ? "Memuat piutang…" : "Tidak ada tagihan untuk filter ini."}</p>}
        {rows.map((r) => (
          <PayRow key={r.saleId} r={r} onPay={pay} />
        ))}
        {!loadingRows && rows.length < totalRows && <button type="button" className="master-load-more" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Memuat…" : `Muat ${Math.min(pageSize, totalRows - rows.length)} piutang berikutnya`}</button>}
      </section>
    </div>
  );
}

function PayRow({ r, onPay }: { r: Receivable; onPay: (r: Receivable, amount: string, method: string) => Promise<void> }) {
  const [amount, setAmount] = useState(r.outstanding);
  const [method, setMethod] = useState("cash");
  const [busy, setBusy] = useState(false);
  const telat = r.dueDate ? r.dueDate < localDateKey(new Date()) : false;
  // setelah cicilan, sisa berubah: isi ulang kolom bayar dengan sisa terbaru
  useEffect(() => setAmount(r.outstanding), [r.outstanding]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await onPay(r, amount, method);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="piutang" onSubmit={submit}>
      <div>
        <b>{r.customer}</b> <small className="muted">{r.invoiceNo}</small>
        <div className="muted">
          sisa {rupiah(r.outstanding)} dari {rupiah(r.total)}
          {r.dueDate && <> · jatuh tempo {r.dueDate}</>}
          {telat && <span className="tag-late"> lewat</span>}
        </div>
      </div>
      <input type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <select value={method} onChange={(e) => setMethod(e.target.value)}>
        <option value="cash">Tunai</option>
        <option value="transfer">Transfer</option>
        <option value="qris">QRIS</option>
        <option value="other">Lain</option>
      </select>
      <button type="button" disabled={busy} onClick={() => setAmount(r.outstanding)}>
        Lunasi
      </button>
      <button disabled={busy || !Number(amount)}>{busy ? "…" : "Bayar"}</button>
    </form>
  );
}

// ---------- Stok: lihat + stok masuk/penyesuaian ----------
type Warehouse = { id: string; code: string; name: string; address: string | null; isDefault: boolean; isActive: boolean };

// =====================================================================
// Master Data: Produk
// =====================================================================

export function MasterProduk() {
  const [products, setProducts] = useState<Product[]>([]);
  const [productLocations, setProductLocations] = useState<StockLocation[]>([]);
  const [productQuery, setProductQuery] = useState("");
  const [unitOptions, setUnitOptions] = useState<{ id: string; code: string; name: string }[]>([]);
  const [tierOptions, setTierOptions] = useState<Tier[]>([]);
  const [form, setForm] = useState<ProductForm>({
    sku: "",
    name: "",
    baseUnit: "",
    minStock: 0,
    costPrice: 0,
    units: [],
  });
  const [error, setError] = useState("");
  const [, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSku, setEditSku] = useState("");
  const [editName, setEditName] = useState("");
  const [editMinStock, setEditMinStock] = useState(0);

  const visibleProducts = products.filter((p) => {
    const locationText = productLocations
      .filter((location) => location.productId === p.id)
      .map((location) => `${location.warehouseCode} ${location.warehouseName} ${location.location}`)
      .join(" ");
    return `${p.sku} ${p.name} ${locationText}`.toLocaleLowerCase().includes(productQuery.trim().toLocaleLowerCase());
  });

  useEffect(() => {
    Promise.all([
      api<Product[]>("/products?limit=100"),
      api<{ id: string; code: string; name: string }[]>("/units"),
      api<Tier[]>("/price-tiers"),
    ])
      .then(async ([p, u, t]) => {
        const productIds = p.map((product) => product.id);
        const locations = productIds.length
          ? await api<StockLocation[]>(`/stock/locations?productIds=${encodeURIComponent(productIds.join(","))}`)
          : [];
        setProducts(p);
        setUnitOptions(u);
        setTierOptions(t);
        setProductLocations(locations);
      })
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoadingProducts(false));
  }, []);

  function setFormField<K extends keyof ProductForm>(key: K, value: ProductForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function setUnitField(index: number, key: keyof ProductUnitForm, value: string | number | boolean) {
    setForm((prev) => {
      const next = [...prev.units];
      next[index] = { ...next[index]!, [key]: value };
      return { ...prev, units: next };
    });
  }

  function addUnit() {
    setForm((prev) => ({
      ...prev,
      units: [
        ...prev.units,
        { unit: "", conversion: 1, barcode: "", isDefaultSale: false, isDefaultPurchase: false, prices: [] },
      ],
    }));
    notifySuccess("Baris satuan ditambahkan");
  }

  function removeUnit(index: number) {
    setForm((prev) => {
      const next = [...prev.units];
      next.splice(index, 1);
      return { ...prev, units: next };
    });
    notifySuccess("Baris satuan dihapus");
  }

  function addPrice(unitIndex: number) {
    setForm((prev) => {
      const next = [...prev.units];
      next[unitIndex] = {
        ...next[unitIndex]!,
        prices: [...next[unitIndex]!.prices, { tier: "", minQty: 1, price: 0 }],
      };
      return { ...prev, units: next };
    });
    notifySuccess("Baris harga ditambahkan");
  }

  function removePrice(unitIndex: number, priceIndex: number) {
    setForm((prev) => {
      const next = [...prev.units];
      next[unitIndex] = {
        ...next[unitIndex]!,
        prices: next[unitIndex]!.prices.filter((_, i) => i !== priceIndex),
      };
      return { ...prev, units: next };
    });
    notifySuccess("Baris harga dihapus");
  }

  function setUnitPriceField(unitIndex: number, priceIndex: number, key: "tier" | "minQty" | "price", value: string | number) {
    setForm((prev) => {
      const next = [...prev.units];
      const prices = [...next[unitIndex]!.prices];
      prices[priceIndex] = { ...prices[priceIndex]!, [key]: value };
      next[unitIndex] = { ...next[unitIndex]!, prices };
      return { ...prev, units: next };
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");

    // Validasi: satuan dasar wajib ada dengan conversion 1
    const hasBaseUnit = form.units.some(
      (u) => u.unit === form.baseUnit && u.conversion === 1
    );
    if (!hasBaseUnit) {
      setError(`Satuan dasar "${form.baseUnit}" wajib ada dengan konversi 1.`);
      setBusy(false);
      return;
    }

    // Validasi: tidak ada kode satuan duplikat
    const unitCodes = form.units.map((u) => u.unit);
    if (new Set(unitCodes).size !== unitCodes.length) {
      setError("Kode satuan tidak boleh duplikat.");
      setBusy(false);
      return;
    }

    // Validasi: maksimal satu default jual dan satu default beli
    const defaultSaleCount = form.units.filter((u) => u.isDefaultSale).length;
    const defaultPurchaseCount = form.units.filter((u) => u.isDefaultPurchase).length;
    if (defaultSaleCount > 1) {
      setError("Hanya boleh satu satuan default jual.");
      setBusy(false);
      return;
    }
    if (defaultPurchaseCount > 1) {
      setError("Hanya boleh satu satuan default beli.");
      setBusy(false);
      return;
    }

    // Validasi: setiap satuan harus memiliki kode dan minimal satu harga
    for (const u of form.units) {
      if (!u.unit) {
        setError("Kode satuan wajib diisi untuk semua baris satuan.");
        setBusy(false);
        return;
      }
      if (u.prices.length === 0) {
        setError(`Satuan ${u.unit} wajib memiliki minimal satu harga.`);
        setBusy(false);
        return;
      }
      for (const pr of u.prices) {
        if (!pr.tier) {
          setError(`Tingkat harga wajib diisi untuk satuan ${u.unit}.`);
          setBusy(false);
          return;
        }
      }
    }

    setBusy(true);
    try {
      await api<{ id: string }>("/products", {
        method: "POST",
        body: JSON.stringify(form),
      });
      setInfo("Produk tersimpan.");
      notifySuccess("Produk berhasil ditambahkan", form.name);
      setForm({ sku: "", name: "", baseUnit: "", minStock: 0, costPrice: 0, units: [] });
      const p = await api<Product[]>("/products?limit=100");
      setProducts(p);
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal menambahkan produk", err);
    } finally {
      setBusy(false);
    }
  }

  async function refreshProducts() {
    const list = await api<Product[]>("/products?limit=100");
    setProducts(list);
  }

  async function saveEditProduct(e: FormEvent, p: Product) {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      await api(`/products/${p.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          sku: editSku.trim(),
          name: editName.trim(),
          minStock: editMinStock,
        }),
      });
      setEditingId(null);
      setInfo("Produk diperbarui.");
      notifySuccess("Produk berhasil diperbarui", p.sku);
      await refreshProducts();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal memperbarui produk", err);
    } finally {
      setBusy(false);
    }
  }

  async function toggleProductActive(p: Product) {
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const nextActive = !(p.isActive ?? true);
      await api(`/products/${p.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: nextActive }),
      });
      setInfo(nextActive ? "Produk diaktifkan." : "Produk dinonaktifkan.");
      notifySuccess(nextActive ? "Produk diaktifkan" : "Produk dinonaktifkan", p.sku);
      await refreshProducts();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Status produk gagal diperbarui", err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      {error && <div className="error">{error}</div>}

      <section className="left">
        <h3>Daftar Produk</h3>
        <label className="master-search">
          Cari produk
          <input value={productQuery} onChange={(e) => setProductQuery(e.target.value)} placeholder="Nama atau SKU" />
        </label>
        <div className="master-table-wrap master-card-wrap" role="region" aria-label="Daftar produk" tabIndex={0}>
        <table className="list master-card-table master-products-table">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Nama</th>
              <th>Lokasi barang</th>
              <th>Dasar</th>
              <th className="num">Satuan</th>
              <th>Status</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {visibleProducts.map((p) =>
              editingId === p.id ? (
                <tr key={p.id} className="master-edit-row is-editing">
                  <td colSpan={7}>
                    <form className="form master-inline-edit" onSubmit={(e) => saveEditProduct(e, p)}>
                      <div className="master-edit-heading">
                        <span className="master-edit-mark">Mengedit produk</span>
                        <strong><span className="master-sku-highlight">{p.sku}</span> · {p.name}</strong>
                      </div>
                      <label>
                        SKU
                        <input autoFocus value={editSku} onChange={(e) => setEditSku(e.target.value)} required />
                      </label>
                      <label>
                        Nama Produk
                        <input value={editName} onChange={(e) => setEditName(e.target.value)} required />
                      </label>
                      <label>
                        Min Stok (dasar)
                        <input
                          type="number"
                          min="0"
                          value={String(editMinStock)}
                          onChange={(e) => setEditMinStock(Number(e.target.value) || 0)}
                        />
                      </label>
                      <div>
                        <button type="submit" className="on" disabled={busy || !editSku.trim() || !editName.trim()}>
                          Simpan
                        </button>
                        <button type="button" disabled={busy} onClick={() => setEditingId(null)}>
                          Batal
                        </button>
                      </div>
                    </form>
                  </td>
                </tr>
              ) : (
                <tr key={p.id}>
                  <td data-label="SKU">{p.sku}</td>
                  <td data-label="Nama">{p.name}</td>
                  <td data-label="Lokasi barang">
                    {(() => {
                      const locations = productLocations.filter((location) => location.productId === p.id);
                      return locations.length ? (
                        <span className="product-location-index" title={locations.map((location) => `${location.warehouseCode}: ${location.location}`).join(" · ")}>
                          {locations.slice(0, 2).map((location) => <span key={location.warehouseId}>⌖ {location.warehouseCode}: {location.location}</span>)}
                          {locations.length > 2 && <small>+{locations.length - 2} gudang</small>}
                        </span>
                      ) : <span className="muted">Belum diatur</span>;
                    })()}
                  </td>
                  <td data-label="Satuan dasar">{p.baseUnit}</td>
                  <td className="num" data-label="Jumlah satuan">{p.units.length}</td>
                  <td data-label="Status"><span className={`master-badge ${(p.isActive ?? true) ? "is-active" : "is-inactive"}`}>{(p.isActive ?? true) ? "Aktif" : "Nonaktif"}</span></td>
                  <td data-label="">
                    <div className="master-row-actions">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setError("");
                        setInfo("");
                        setEditingId(p.id);
                        setEditSku(p.sku);
                        setEditName(p.name);
                        setEditMinStock(Number(p.minStock ?? 0) || 0);
                      }}
                    >
                      Edit
                    </button>
                    <button type="button" disabled={busy} onClick={() => toggleProductActive(p)}>
                      {(p.isActive ?? true) ? "Nonaktifkan" : "Aktifkan"}
                    </button>
                    </div>
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
        </div>
        {!products.length && <p className="master-empty">{loadingProducts ? "Memuat produk…" : "Belum ada produk."}</p>}
        {products.length > 0 && !visibleProducts.length && <p className="master-empty">Produk tidak ditemukan.</p>}
      </section>

      <section className="right">
        <h3>Tambah Produk</h3>
        <form className="form" onSubmit={submit}>
          <label>
            SKU
            <input
              value={form.sku}
              onChange={(e) => setFormField("sku", e.target.value)}
              placeholder="mis. SMN-001"
              required
            />
          </label>
          <label>
            Nama Produk
            <input value={form.name} onChange={(e) => setFormField("name", e.target.value)} required />
          </label>
          <label>
            Satuan Dasar
            <select value={form.baseUnit} onChange={(e) => setFormField("baseUnit", e.target.value)} required>
              <option value="">— pilih —</option>
              {unitOptions.map((u) => (
                <option key={u.id} value={u.code}>
                  {u.code} · {u.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Min Stok (dasar)
            <input
              type="number"
              min="0"
              value={form.minStock}
              onChange={(e) => setFormField("minStock", Number(e.target.value) || 0)}
            />
          </label>
          <label>
            Harga Pokok (dasar)
            <input
              type="number"
              min="0"
              step="0.01"
              value={form.costPrice}
              onChange={(e) => setFormField("costPrice", Number(e.target.value) || 0)}
            />
          </label>

          <div className="master-section-heading">
            <h4>Satuan &amp; Harga Awal</h4>
            <p className="muted">Atur satuan jual/beli, konversi ke satuan dasar, dan harga awal setiap tingkat.</p>
          </div>
          {form.units.map((unit, ui) => (
            <div key={ui} className="unit-row">
              <div className="unit-head">
                <span>Satuan {ui + 1}</span>
                <button type="button" onClick={() => removeUnit(ui)} className="danger small">×</button>
              </div>
              <label>
                Kode Satuan
                <select
                  value={unit.unit}
                  onChange={(e) => setUnitField(ui, "unit", e.target.value)}
                  required
                >
                  <option value="">— pilih —</option>
                  {unitOptions.map((o) => (
                    <option key={o.id} value={o.code}>
                      {o.code} · {o.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Konversi (dasar per 1 satuan)
                <input
                  type="number"
                  min="0.000001"
                  step="0.000001"
                  value={String(unit.conversion)}
                  onChange={(e) => setUnitField(ui, "conversion", Number(e.target.value) || 1)}
                  required
                />
              </label>
              <label>
                Barcode (opsional)
                <input value={unit.barcode} onChange={(e) => setUnitField(ui, "barcode", e.target.value)} />
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={unit.isDefaultSale}
                  onChange={(e) => setUnitField(ui, "isDefaultSale", e.target.checked)}
                />
                Default jual
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={unit.isDefaultPurchase}
                  onChange={(e) => setUnitField(ui, "isDefaultPurchase", e.target.checked)}
                />
                Default beli
              </label>

              <h5>Harga per Tingkat</h5>
              {unit.prices.map((price, pi) => (
                <div key={pi} className="price-row">
                  <label>
                    Tingkat
                    <select
                      value={price.tier}
                      onChange={(e) => setUnitPriceField(ui, pi, "tier", e.target.value)}
                      required
                    >
                      <option value="">— pilih —</option>
                      {tierOptions.map((t) => (
                        <option key={t.code} value={t.code}>
                          {t.code} · {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Min Qty
                    <input
                      type="number"
                      min="1"
                      value={String(price.minQty)}
                      onChange={(e) => setUnitPriceField(ui, pi, "minQty", Number(e.target.value) || 1)}
                      required
                    />
                  </label>
                  <label>
                    Harga
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={String(price.price)}
                      onChange={(e) => setUnitPriceField(ui, pi, "price", Number(e.target.value) || 0)}
                      required
                    />
                  </label>
                  <button type="button" onClick={() => removePrice(ui, pi)} className="danger small">×</button>
                </div>
              ))}
              <button type="button" onClick={() => addPrice(ui)}>+ Harga</button>
            </div>
          ))}
          <button type="button" onClick={addUnit}>+ Satuan</button>

          <button
            className="pay"
            disabled={busy || !form.sku || !form.name || !form.baseUnit || form.units.length === 0}
          >
            {busy ? "Menyimpan…" : "Simpan Produk"}
          </button>
        </form>
      </section>
    </div>
  );
}

// =====================================================================
// Master Data: Harga
// =====================================================================

export function MasterHarga() {
  const [products, setProducts] = useState<Product[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [productQuery, setProductQuery] = useState("");
  const [error, setError] = useState("");
  const [, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  // Keyed by unitId only (UUID may contain dashes, so never split on "-")
  const [editedPrices, setEditedPrices] = useState<Map<string, { tier: string; minQty: number; price: number }[]>>(
    new Map()
  );

  useEffect(() => {
    api<Tier[]>("/price-tiers")
      .then(setTiers)
      .catch((err) => setError((err as Error).message));
  }, []);

  async function loadProducts() {
    try {
      const p = await api<Product[]>("/products?limit=200");
      setProducts(p);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProductsLoading(false);
    }
  }

  useEffect(() => {
    loadProducts();
  }, []);

  const product = products.find((p) => p.id === selectedProductId);
  const matchingProducts = products.filter((p) =>
    `${p.sku} ${p.name}`.toLocaleLowerCase().includes(productQuery.trim().toLocaleLowerCase())
  );

  useEffect(() => {
    if (!product) {
      setEditedPrices(new Map());
      return;
    }
    const m = new Map<string, { tier: string; minQty: number; price: number }[]>();
    product.units.forEach((u) => {
      m.set(
        u.id,
        u.prices.map((pr) => ({
          tier: pr.tier,
          minQty: Number(pr.minQty),
          price: Number(pr.price),
        }))
      );
    });
    setEditedPrices(m);
  }, [product]);

  function setPriceValue(unitId: string, priceIndex: number, key: "tier" | "minQty" | "price", value: string | number) {
    const arr = editedPrices.get(unitId) ?? [];
    const current = arr[priceIndex];
    if (!current) return;
    const next = new Map(editedPrices);
    const nextArr = [...arr];
    if (key === "tier") {
      const newTier = value as string;
      // Jika tier baru sudah ada di unit ini, skip (hindari duplikat)
      if (nextArr.some((p, i) => i !== priceIndex && p.tier === newTier)) return;
      nextArr[priceIndex] = { ...current, tier: newTier };
    } else {
      nextArr[priceIndex] = { ...current, [key]: value };
    }
    next.set(unitId, nextArr);
    setEditedPrices(next);
  }

  function addPrice(unitId: string) {
    const arr = editedPrices.get(unitId) ?? [];
    const next = new Map(editedPrices);
    next.set(unitId, [...arr, { tier: "", minQty: 1, price: 0 }]);
    setEditedPrices(next);
    notifySuccess("Tingkat harga ditambahkan");
  }

  function removePrice(unitId: string, priceIndex: number) {
    const arr = editedPrices.get(unitId) ?? [];
    const next = new Map(editedPrices);
    next.set(unitId, arr.filter((_, index) => index !== priceIndex));
    setEditedPrices(next);
    notifySuccess("Tingkat harga dihapus");
  }

  async function savePrices() {
    if (!product) return;
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const prices: Array<{ productUnitId: string; tier: string; minQty: number; price: number }> = [];
      editedPrices.forEach((arr, unitId) => {
        arr.forEach((v) => {
          prices.push({ productUnitId: unitId, tier: v.tier, minQty: v.minQty, price: v.price });
        });
      });
      await api(`/products/${product.id}/prices`, {
        method: "PATCH",
        body: JSON.stringify({ prices }),
      });
      setInfo("Harga tersimpan.");
      notifySuccess("Harga produk berhasil disimpan", product.name);
      await loadProducts();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal menyimpan harga", err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="master-price-layout">
      {error && <div className="error">{error}</div>}

      <section className="left">
        <div className="master-price-picker-head">
          <span className="master-edit-mark">Master data</span>
          <h3>Pilih Produk</h3>
          <p className="muted">Cari nama atau SKU untuk mengatur harga jual per satuan dan tingkat pelanggan.</p>
        </div>
        <label className="master-search">
          Cari produk berdasarkan nama atau SKU
          <input
            value={product ? `${product.sku} · ${product.name}` : productQuery}
            readOnly={!!product}
            onChange={(e) => {
              setSelectedProductId("");
              setProductQuery(e.target.value);
            }}
            placeholder="Mis. SMN-001 atau Semen"
            role="combobox"
            aria-expanded={!product && productQuery.trim().length > 0}
            aria-controls="master-price-results"
          />
        </label>
        {product && (
          <button type="button" className="master-change-product" onClick={() => {
            setSelectedProductId("");
            setProductQuery("");
          }}>
            Pilih produk lain
          </button>
        )}
        {!product && productQuery.trim() && (
          <div className="master-search-results" id="master-price-results" role="listbox" aria-label="Hasil pencarian produk">
            {matchingProducts.slice(0, 8).map((p) => (
              <button
                type="button"
                key={p.id}
                role="option"
                aria-selected={false}
                onClick={() => {
                  setSelectedProductId(p.id);
                  setProductQuery("");
                }}
              >
                <b>{p.sku}</b><span>{p.name}</span>
              </button>
            ))}
            {!matchingProducts.length && <p className="master-empty">Produk tidak ditemukan.</p>}
          </div>
        )}
        {!products.length && <p className="master-empty">{productsLoading ? "Memuat produk…" : "Belum ada produk."}</p>}
      </section>

      <section className="right">
        {!product ? (
          <div className="master-price-empty">
            <span className="master-price-empty-icon" aria-hidden="true">Rp</span>
            <h3>Harga Produk</h3>
            <p className="muted">Pilih produk dari panel kiri untuk melihat dan mengubah harga per satuan.</p>
          </div>
        ) : (
          <>
            <div className="master-price-product-head">
              <div>
                <span className="master-edit-mark">Produk terpilih</span>
                <h3>{product.name}</h3>
              </div>
              <div className="master-price-product-meta">
                <span className="master-sku-highlight">{product.sku}</span>
                <span className="muted">Satuan dasar: {product.baseUnit}</span>
              </div>
            </div>
            <p className="muted master-price-hint">Atur harga minimum untuk setiap tingkat pelanggan. Harga berlaku mulai dari jumlah minimum yang ditentukan.</p>
            <form className="form" onSubmit={(e) => { e.preventDefault(); savePrices(); }}>
              {product.units.map((u) => {
                const prices = editedPrices.get(u.id) ?? u.prices.map((pr) => ({
                  tier: pr.tier,
                  minQty: Number(pr.minQty),
                  price: Number(pr.price),
                }));
                return (
                  <div key={u.id} className="unit-row">
                    <div className="unit-head">
                      <strong>{u.unit}</strong>
                      <span className="muted">(×{Number(u.conversion)} {product.baseUnit})</span>
                      {u.isDefaultSale && <span className="master-badge is-default">Default jual</span>}
                      {u.isDefaultPurchase && <span className="master-badge is-default">Default beli</span>}
                    </div>
                    <div className="master-price-entries">
                      {prices.map((pr, pi) => (
                        <div className="master-price-entry" key={`${u.id}-${pi}`}>
                          <div className="master-price-entry-head">
                            <b>Harga {pi + 1}</b>
                            <button
                              type="button"
                              className="danger small"
                              aria-label={`Hapus harga ${pi + 1} untuk satuan ${u.unit}`}
                              onClick={() => removePrice(u.id, pi)}
                            >×</button>
                          </div>
                          <label>
                            Tingkat pelanggan
                            <select
                              value={pr.tier}
                              onChange={(e) => setPriceValue(u.id, pi, "tier", e.target.value)}
                              required
                            >
                              <option value="">— pilih tingkat —</option>
                              {tiers.map((t) => (
                                <option key={t.code} value={t.code}>{t.code} · {t.name}</option>
                              ))}
                            </select>
                          </label>
                          <div className="master-price-entry-fields">
                            <label>
                              Harga mulai qty
                              <input
                                type="number"
                                min="1"
                                value={String(pr.minQty)}
                                onChange={(e) => setPriceValue(u.id, pi, "minQty", Number(e.target.value) || 1)}
                                required
                              />
                            </label>
                            <label>
                              Harga per {u.unit} (Rp)
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={String(pr.price)}
                                onChange={(e) => setPriceValue(u.id, pi, "price", Number(e.target.value) || 0)}
                                required
                              />
                            </label>
                          </div>
                        </div>
                      ))}
                      {!prices.length && <p className="master-empty">Belum ada harga untuk satuan ini.</p>}
                    </div>
                    <button type="button" className="master-add-price" onClick={() => addPrice(u.id)}>+ Tambah tingkat harga</button>
                  </div>
                );
              })}
              <button
                className="pay master-price-save"
                disabled={busy}
              >
                {busy ? "Menyimpan…" : "Simpan Harga"}
              </button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}

// =====================================================================
// Master Data: Pelanggan
// =====================================================================

export function MasterPelanggan() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customersLoading, setCustomersLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMoreCustomers, setHasMoreCustomers] = useState(false);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerStatus, setCustomerStatus] = useState<"active" | "inactive" | "all">("active");
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [form, setForm] = useState<CustomerForm>({
    name: "",
    phone: "",
    tier: "",
    creditLimit: 0,
    paymentTermDays: 0,
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<CustomerForm>({
    name: "",
    phone: "",
    tier: "",
    creditLimit: 0,
    paymentTermDays: 0,
  });
  const [error, setError] = useState("");
  const [, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const customerRequestId = useRef(0);

  const customerPageSize = 50;

  async function loadCustomerPage(offset = 0, append = false) {
    const requestId = ++customerRequestId.current;
    if (append) setLoadingMore(true);
    else setCustomersLoading(true);
    setError("");
    const params = new URLSearchParams({
      q: customerQuery.trim(),
      status: customerStatus,
      limit: String(customerPageSize),
      offset: String(offset),
    });
    try {
      const result = await api<Customer[]>(`/customers?${params.toString()}`);
      if (requestId !== customerRequestId.current) return;
      setCustomers((current) => append ? [...current, ...result] : result);
      setHasMoreCustomers(result.length === customerPageSize);
    } catch (err) {
      if (requestId === customerRequestId.current) setError((err as Error).message);
    } finally {
      if (requestId === customerRequestId.current) {
        setCustomersLoading(false);
        setLoadingMore(false);
      }
    }
  }

  async function refreshCustomers() {
    await loadCustomerPage();
  }

  useEffect(() => {
    api<Tier[]>("/price-tiers")
      .then(setTiers)
      .catch((err) => setError((err as Error).message));
  }, []);

  useEffect(() => {
    customerRequestId.current += 1;
    setCustomers([]);
    setHasMoreCustomers(false);
    setCustomersLoading(true);
    const timer = setTimeout(() => void loadCustomerPage(), 180);
    return () => clearTimeout(timer);
  }, [customerQuery, customerStatus]);

  function setFormField<K extends keyof CustomerForm>(key: K, value: CustomerForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function startEdit(c: Customer) {
    setError("");
    setInfo("");
    setEditingId(c.id);
    setEditForm({
      name: c.name,
      phone: c.phone ?? "",
      tier: c.tier ?? "",
      creditLimit: Number(c.creditLimit) || 0,
      paymentTermDays: c.paymentTermDays,
    });
  }

  async function saveEdit(e: FormEvent, id: string) {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      await api(`/customers/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editForm.name,
          phone: editForm.phone.trim() ? editForm.phone.trim() : null,
          tier: editForm.tier,
          creditLimit: editForm.creditLimit,
          paymentTermDays: editForm.paymentTermDays,
        }),
      });
      setEditingId(null);
      setInfo("Pelanggan diperbarui.");
      notifySuccess("Pelanggan berhasil diperbarui", editForm.name);
      await refreshCustomers();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal memperbarui pelanggan", err);
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      await api<{ id: string }>("/customers", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          phone: form.phone || undefined,
          tier: form.tier,
          creditLimit: form.creditLimit,
          paymentTermDays: form.paymentTermDays,
        }),
      });
      setInfo("Pelanggan tersimpan.");
      notifySuccess("Pelanggan berhasil ditambahkan", form.name);
      setForm({ name: "", phone: "", tier: "", creditLimit: 0, paymentTermDays: 0 });
      await refreshCustomers();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal menambahkan pelanggan", err);
    } finally {
      setBusy(false);
    }
  }

  async function toggleCustomerActive(customer: Customer) {
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const nextActive = customer.isActive === false;
      await api(`/customers/${customer.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: nextActive }),
      });
      setInfo(nextActive ? `${customer.name} diaktifkan kembali.` : `${customer.name} dinonaktifkan. Riwayat transaksi tetap tersimpan.`);
      notifySuccess(nextActive ? "Pelanggan diaktifkan kembali" : "Pelanggan dinonaktifkan", customer.name);
      await refreshCustomers();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Status pelanggan gagal diperbarui", err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      {error && <div className="error">{error}</div>}

      <section className="left">
        <h3>Daftar Pelanggan</h3>
        <div className="master-customer-toolbar">
          <label className="master-search">
            Cari nama atau telepon
            <input
              type="search"
              value={customerQuery}
              onChange={(e) => setCustomerQuery(e.target.value)}
              placeholder="Nama / nomor telepon"
            />
          </label>
          <label className="master-search">
            Status pelanggan
            <select value={customerStatus} onChange={(e) => setCustomerStatus(e.target.value as typeof customerStatus)}>
              <option value="active">Aktif</option>
              <option value="inactive">Nonaktif</option>
              <option value="all">Semua status</option>
            </select>
          </label>
        </div>
        <p className="master-customer-note">Pelanggan nonaktif tidak muncul di kasir. Riwayat transaksi tetap tersimpan.</p>
        <div className="master-table-wrap master-card-wrap" role="region" aria-label="Daftar pelanggan" tabIndex={0}>
        <table className="list master-card-table">
          <thead>
            <tr>
              <th>Nama</th>
              <th>Telepon</th>
              <th>Tingkat</th>
              <th className="num">Limit Piutang</th>
              <th className="num">Tempo (hari)</th>
              <th>Status</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {customers.map((c) => (
              editingId === c.id ? (
                <tr key={c.id} className="master-edit-row">
                  <td colSpan={7}>
                    <form className="form" onSubmit={(e) => saveEdit(e, c.id)}>
                      <label>
                        Nama
                        <input value={editForm.name} onChange={(e) => setEditForm((p) => ({ ...p, name: e.target.value }))} required />
                      </label>
                      <label>
                        Telepon
                        <input value={editForm.phone} onChange={(e) => setEditForm((p) => ({ ...p, phone: e.target.value }))} />
                      </label>
                      <label>
                        Tingkat Harga
                        <select value={editForm.tier} onChange={(e) => setEditForm((p) => ({ ...p, tier: e.target.value }))} required>
                          <option value="">— pilih —</option>
                          {tiers.map((t) => (
                            <option key={t.code} value={t.code}>{t.code} · {t.name}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Limit Piutang (Rp)
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={String(editForm.creditLimit)}
                          onChange={(e) => setEditForm((p) => ({ ...p, creditLimit: Number(e.target.value) || 0 }))}
                        />
                      </label>
                      <label>
                        Jatuh Tempo (hari)
                        <input
                          type="number"
                          min="0"
                          value={String(editForm.paymentTermDays)}
                          onChange={(e) => setEditForm((p) => ({ ...p, paymentTermDays: Number(e.target.value) || 0 }))}
                        />
                      </label>
                      <div>
                        <button type="submit" className="on" disabled={busy || !editForm.name || !editForm.tier}>
                          Simpan
                        </button>
                        <button type="button" disabled={busy} onClick={() => setEditingId(null)}>
                          Batal
                        </button>
                      </div>
                    </form>
                  </td>
                </tr>
              ) : (
                <tr key={c.id}>
                  <td data-label="Nama">{c.name}</td>
                  <td data-label="Telepon">{c.phone ?? "—"}</td>
                  <td data-label="Tingkat harga">{c.tier ? <span className="master-badge is-default">{c.tier}</span> : "—"}</td>
                  <td className="num" data-label="Limit piutang">{rupiah(c.creditLimit)}</td>
                  <td className="num" data-label="Tempo">{c.paymentTermDays} hari</td>
                  <td data-label="Status"><span className={`master-badge ${c.isActive === false ? "is-inactive" : "is-active"}`}>{c.isActive === false ? "Nonaktif" : "Aktif"}</span></td>
                  <td data-label="">
                    <div className="master-row-actions">
                      <button type="button" disabled={busy} onClick={() => startEdit(c)}>Edit</button>
                      <button
                        type="button"
                        className={c.isActive === false ? "" : "danger"}
                        disabled={busy}
                        onClick={() => void toggleCustomerActive(c)}
                      >
                        {c.isActive === false ? "Aktifkan" : "Nonaktifkan"}
                      </button>
                    </div>
                  </td>
                </tr>
              )
            ))}
          </tbody>
        </table>
        </div>
        {!customers.length && <p className="master-empty">{customersLoading ? "Memuat pelanggan…" : customerQuery.trim() ? "Tidak ada pelanggan yang cocok dengan pencarian." : "Belum ada pelanggan untuk status ini."}</p>}
        {hasMoreCustomers && (
          <button type="button" className="master-load-more" disabled={loadingMore} onClick={() => void loadCustomerPage(customers.length, true)}>
            {loadingMore ? "Memuat…" : "Muat 50 pelanggan berikutnya"}
          </button>
        )}
      </section>

      <section className="right">
        <h3>Tambah Pelanggan</h3>
        <form className="form" onSubmit={submit}>
          <label>
            Nama
            <input value={form.name} onChange={(e) => setFormField("name", e.target.value)} required />
          </label>
          <label>
            Telepon
            <input value={form.phone} onChange={(e) => setFormField("phone", e.target.value)} />
          </label>
          <label>
            Tingkat Harga Default
            <select value={form.tier} onChange={(e) => setFormField("tier", e.target.value)} required>
              <option value="">— pilih —</option>
              {tiers.map((t) => (
                <option key={t.code} value={t.code}>{t.code} · {t.name}</option>
              ))}
            </select>
          </label>
          <label>
            Limit Piutang (Rp)
            <input
              type="number"
              min="0"
              step="0.01"
              value={String(form.creditLimit)}
              onChange={(e) => setFormField("creditLimit", Number(e.target.value) || 0)}
            />
          </label>
          <label>
            Jatuh Tempo (hari)
            <input
              type="number"
              min="0"
              value={String(form.paymentTermDays)}
              onChange={(e) => setFormField("paymentTermDays", Number(e.target.value) || 0)}
            />
          </label>
          <button className="pay" disabled={busy || !form.name || !form.tier}>
            {busy ? "Menyimpan…" : "Simpan Pelanggan"}
          </button>
        </form>
      </section>
    </div>
  );
}

// =====================================================================
// Master Data: User
// =====================================================================

export function MasterUser() {
  const [users, setUsers] = useState<User[]>([]);
  const [usersLoading, setUsersLoading] = useState(true);
  const [form, setForm] = useState<UserForm>({
    email: "",
    name: "",
    password: "",
    role: "cashier",
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState<UserForm["role"]>("cashier");
  const [error, setError] = useState("");
  const [, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [userQuery, setUserQuery] = useState("");
  const [userStatus, setUserStatus] = useState<"active" | "inactive" | "all">("active");
  const visibleUsers = users.filter((user) => {
    const query = userQuery.trim().toLocaleLowerCase();
    return (!query || `${user.name} ${user.email} ${user.role}`.toLocaleLowerCase().includes(query)) &&
      (userStatus === "all" || user.is_active === (userStatus === "active"));
  });

  async function refreshUsers() {
    const u = await api<User[]>("/users");
    setUsers(u);
  }

  useEffect(() => {
    refreshUsers()
      .catch((err) => setError((err as Error).message))
      .finally(() => setUsersLoading(false));
  }, []);

  function setFormField<K extends keyof UserForm>(key: K, value: UserForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function startEdit(u: User) {
    setError("");
    setInfo("");
    setEditingId(u.id);
    setEditName(u.name);
    setEditRole(u.role);
  }

  async function saveUser(e: FormEvent, id: string) {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      await api(`/users/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: editName, role: editRole }),
      });
      setEditingId(null);
      setInfo("Akun diperbarui.");
      notifySuccess("Akun berhasil diperbarui", editName);
      await refreshUsers();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal memperbarui akun", err);
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(u: User) {
    setError("");
    setInfo("");
    setBusy(true);
    try {
      await api(`/users/${u.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: !u.is_active }),
      });
      setInfo(!u.is_active ? "Akun diaktifkan." : "Akun dinonaktifkan.");
      notifySuccess(!u.is_active ? "Akun diaktifkan" : "Akun dinonaktifkan", u.name);
      await refreshUsers();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Status akun gagal diperbarui", err);
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      await api<{ id: string }>("/users", {
        method: "POST",
        body: JSON.stringify(form),
      });
      setInfo("Akun tersimpan.");
      notifySuccess("Akun berhasil ditambahkan", form.name);
      setForm({ email: "", name: "", password: "", role: "cashier" });
      await refreshUsers();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal menambahkan akun", err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      {error && <div className="error">{error}</div>}

      <section className="left">
        <h3>Daftar Akun</h3>
        <div className="master-customer-toolbar">
          <label className="master-search">Cari akun<input type="search" value={userQuery} onChange={(e) => setUserQuery(e.target.value)} placeholder="Nama, email, atau role" /></label>
          <label className="master-search">Status akun<select value={userStatus} onChange={(e) => setUserStatus(e.target.value as typeof userStatus)}><option value="active">Aktif</option><option value="inactive">Nonaktif</option><option value="all">Semua status</option></select></label>
        </div>
        <div className="master-table-wrap master-card-wrap" role="region" aria-label="Daftar akun" tabIndex={0}>
        <table className="list master-card-table">
          <thead>
            <tr>
              <th>Nama</th>
              <th>Email</th>
              <th>Role</th>
              <th>Aktif</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {visibleUsers.map((u) => (
              editingId === u.id ? (
                <tr key={u.id} className="master-edit-row">
                  <td colSpan={5}>
                    <form className="form" onSubmit={(e) => saveUser(e, u.id)}>
                      <label>
                        Nama
                        <input value={editName} onChange={(e) => setEditName(e.target.value)} required />
                      </label>
                      <label>
                        Role
                        <select value={editRole} onChange={(e) => setEditRole(e.target.value as UserForm["role"])}>
                          <option value="cashier">Kasir</option>
                          <option value="warehouse">Gudang</option>
                          <option value="admin">Admin</option>
                          <option value="owner">Owner</option>
                        </select>
                      </label>
                      <div>
                        <button type="submit" className="on" disabled={busy || !editName}>
                          Simpan
                        </button>
                        <button type="button" disabled={busy} onClick={() => setEditingId(null)}>
                          Batal
                        </button>
                      </div>
                    </form>
                  </td>
                </tr>
              ) : (
                <tr key={u.id}>
                  <td data-label="Nama">{u.name}</td>
                  <td data-label="Email">{u.email}</td>
                  <td data-label="Peran">{u.role}</td>
                  <td data-label="Status"><span className={`master-badge ${u.is_active ? "is-active" : "is-inactive"}`}>{u.is_active ? "Aktif" : "Nonaktif"}</span></td>
                  <td data-label="">
                    <div className="master-row-actions">
                    <button type="button" disabled={busy} onClick={() => startEdit(u)}>
                      Edit
                    </button>
                    <button type="button" disabled={busy} onClick={() => toggleActive(u)}>
                      {u.is_active ? "Nonaktifkan" : "Aktifkan"}
                    </button>
                    </div>
                  </td>
                </tr>
              )
            ))}
          </tbody>
        </table>
        </div>
        {!visibleUsers.length && <p className="master-empty">{usersLoading ? "Memuat akun…" : userQuery.trim() ? "Tidak ada akun yang cocok." : "Tidak ada akun untuk status ini."}</p>}
      </section>

      <section className="right">
        <h3>Tambah Akun Kasir / Gudang</h3>
        <form className="form" onSubmit={submit}>
          <label>
            Email
            <input type="email" value={form.email} onChange={(e) => setFormField("email", e.target.value)} required />
          </label>
          <label>
            Nama
            <input value={form.name} onChange={(e) => setFormField("name", e.target.value)} required />
          </label>
          <label>
            Password (min 8 karakter)
            <input type="password" value={form.password} onChange={(e) => setFormField("password", e.target.value)} required />
          </label>
          <label>
            Role
            <select value={form.role} onChange={(e) => setFormField("role", e.target.value as UserForm["role"])} required>
              <option value="cashier">Kasir</option>
              <option value="warehouse">Gudang</option>
              <option value="admin">Admin</option>
            </select>
          </label>
          <button className="pay" disabled={busy || !form.email || !form.name || !form.password}>
            {busy ? "Menyimpan…" : "Simpan Akun"}
          </button>
        </form>
      </section>
    </div>
  );
}

// =====================================================================
// Master Data: Wrapper
// =====================================================================


function MasterGudang() {
  const [rows, setRows] = useState<Warehouse[]>([]);
  const [warehousesLoading, setWarehousesLoading] = useState(true);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [error, setError] = useState("");
  const [, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [warehouseQuery, setWarehouseQuery] = useState("");
  const [warehouseStatus, setWarehouseStatus] = useState<"active" | "inactive" | "all">("active");
  const visibleWarehouses = rows.filter((warehouse) => {
    const query = warehouseQuery.trim().toLocaleLowerCase();
    return (!query || `${warehouse.code} ${warehouse.name} ${warehouse.address ?? ""}`.toLocaleLowerCase().includes(query)) &&
      (warehouseStatus === "all" || warehouse.isActive === (warehouseStatus === "active"));
  });

  function load() {
    api<Warehouse[]>("/warehouses")
      .then(setRows)
      .catch((err) => setError((err as Error).message))
      .finally(() => setWarehousesLoading(false));
  }
  useEffect(load, []);

  async function createWh(e: FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const created = await api<Warehouse>("/warehouses", {
        method: "POST",
        body: JSON.stringify({
          code: code.trim(),
          name: name.trim(),
          address: address.trim() || null,
          isDefault,
        }),
      });
      setInfo(`Gudang ${created.code} — ${created.name} ditambahkan.`);
      notifySuccess("Gudang berhasil ditambahkan", `${created.code} · ${created.name}`);
      setCode("");
      setName("");
      setAddress("");
      setIsDefault(false);
      load();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal menambahkan gudang", err);
    } finally {
      setBusy(false);
    }
  }

  async function setDefault(id: string) {
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const updated = await api<Warehouse>(`/warehouses/${encodeURIComponent(id)}/default`, {
        method: "PATCH",
      });
      setInfo(`Gudang default diubah ke ${updated.code} — ${updated.name}.`);
      notifySuccess("Gudang default diperbarui", `${updated.code} · ${updated.name}`);
      load();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal mengubah gudang default", err);
    } finally {
      setBusy(false);
    }
  }

  function startEdit(w: Warehouse) {
    setEditingId(w.id);
    setEditName(w.name);
    setEditAddress(w.address ?? "");
    setError("");
    setInfo("");
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingId) return;
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const updated = await api<Warehouse>(`/warehouses/${encodeURIComponent(editingId)}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editName.trim(),
          address: editAddress.trim() || null,
        }),
      });
      setInfo(`Gudang ${updated.code} diperbarui.`);
      notifySuccess("Gudang berhasil diperbarui", updated.code);
      setEditingId(null);
      load();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal memperbarui gudang", err);
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(w: Warehouse) {
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const nextActive = !w.isActive;
      const updated = await api<Warehouse>(`/warehouses/${encodeURIComponent(w.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: nextActive }),
      });
      setInfo(`Gudang ${updated.code} kini ${updated.isActive ? "aktif" : "nonaktif"}.`);
      notifySuccess(updated.isActive ? "Gudang diaktifkan" : "Gudang dinonaktifkan", updated.code);
      if (editingId === w.id && !nextActive) setEditingId(null);
      load();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Status gudang gagal diperbarui", err);
    } finally {
      setBusy(false);
    }
  }

  const editingWarehouse = rows.find((w) => w.id === editingId);

  return (
    <div className="page">
      <section className="left">
        <h3>Daftar Gudang</h3>
        {error && <div className="error">{error}</div>}
        <div className="master-customer-toolbar">
          <label className="master-search">Cari gudang<input type="search" value={warehouseQuery} onChange={(e) => setWarehouseQuery(e.target.value)} placeholder="Kode, nama, atau alamat" /></label>
          <label className="master-search">Status gudang<select value={warehouseStatus} onChange={(e) => setWarehouseStatus(e.target.value as typeof warehouseStatus)}><option value="active">Aktif</option><option value="inactive">Nonaktif</option><option value="all">Semua status</option></select></label>
        </div>
        <div className="master-table-wrap master-card-wrap" role="region" aria-label="Daftar gudang" tabIndex={0}>
        <table className="list master-card-table">
          <thead>
            <tr>
              <th>Kode</th>
              <th>Nama</th>
              <th>Alamat</th>
              <th>Status</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {visibleWarehouses.map((w) => (
              <tr key={w.id}>
                <td data-label="Kode"><b>{w.code}</b></td>
                <td data-label="Nama">{w.name}</td>
                <td className="muted" data-label="Alamat">{w.address || "—"}</td>
                <td data-label="Status">
                  <span className={`master-badge ${w.isDefault ? "is-default" : w.isActive ? "is-active" : "is-inactive"}`}>
                    {w.isDefault ? "Default" : w.isActive ? "Aktif" : "Nonaktif"}
                  </span>
                </td>
                <td data-label="">
                  <div className="master-row-actions">
                    <button type="button" disabled={busy} onClick={() => startEdit(w)}>
                      Edit
                    </button>
                    {!w.isDefault && w.isActive && (
                      <button type="button" disabled={busy} onClick={() => setDefault(w.id)}>
                        Jadikan Default
                      </button>
                    )}
                    {!w.isDefault && (
                      <button type="button" disabled={busy} onClick={() => toggleActive(w)}>
                        {w.isActive ? "Nonaktifkan" : "Aktifkan"}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        {!visibleWarehouses.length && <p className="master-empty">{warehousesLoading ? "Memuat gudang…" : warehouseQuery.trim() ? "Tidak ada gudang yang cocok." : "Tidak ada gudang untuk status ini."}</p>}
      </section>

      <section className="right">
        <h3>Tambah Gudang</h3>
        <form className="form" onSubmit={createWh}>
          <label>
            Kode Gudang
            <input
              placeholder="mis. CAB1"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              maxLength={24}
              required
            />
          </label>
          <label>
            Nama Gudang
            <input
              placeholder="mis. Gudang Cabang Kemayoran"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={100}
              required
            />
          </label>
          <label>
            Alamat (opsional)
            <input
              placeholder="Alamat / lokasi gudang"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              maxLength={250}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
            />
            Jadikan gudang default
          </label>
          <button className="pay" disabled={busy || code.trim().length < 2 || name.trim().length < 2}>
            {busy ? "Menyimpan…" : "Simpan Gudang"}
          </button>
        </form>
      
        {editingId && (
          <form className="form master-edit-form" onSubmit={saveEdit}>
            <h4>Edit Gudang · {editingWarehouse ? `${editingWarehouse.code} — ${editingWarehouse.name}` : ""}</h4>
            <label>
              Nama Gudang
              <input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                maxLength={100}
                required
              />
            </label>
            <label>
              Alamat (opsional)
              <input
                value={editAddress}
                onChange={(e) => setEditAddress(e.target.value)}
                maxLength={250}
              />
            </label>
            <div className="master-form-actions">
              <button className="pay" disabled={busy || editName.trim().length < 2}>
                {busy ? "Menyimpan…" : "Simpan Perubahan"}
              </button>
              <button type="button" disabled={busy} onClick={() => setEditingId(null)}>
                Batal
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

export function Master({ me }: { me: Me }) {
  const [tab, setTab] = useState<"produk" | "harga" | "pelanggan" | "gudang" | "user">("produk");
  const [visited, setVisited] = useState<Set<string>>(() => new Set(["produk"]));

  const tabs: [string, string][] = [
    ["produk", "Produk"],
    ["harga", "Harga"],
    ["pelanggan", "Pelanggan"],
    ["gudang", "Gudang"],
    ["user", "Akun"],
  ];

  return (
    <div className="master">
      <nav className="sub-tabs" aria-label="Master data">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={tab === id ? "on" : ""}
            aria-current={tab === id ? "page" : undefined}
            onClick={() => {
              const next = id as "produk" | "harga" | "pelanggan" | "gudang" | "user";
              setTab(next);
              setVisited((previous) => new Set(previous).add(next));
            }}
          >
            {label}
          </button>
        ))}
      </nav>

      <div className="master-content">
        {visited.has("produk") && <div className={`master-tab-panel ${tab === "produk" ? "is-active" : ""}`} hidden={tab !== "produk"}><MasterProduk /></div>}
        {visited.has("harga") && <div className={`master-tab-panel ${tab === "harga" ? "is-active" : ""}`} hidden={tab !== "harga"}><MasterHarga /></div>}
        {visited.has("pelanggan") && <div className={`master-tab-panel ${tab === "pelanggan" ? "is-active" : ""}`} hidden={tab !== "pelanggan"}><MasterPelanggan /></div>}
        {visited.has("gudang") && <div className={`master-tab-panel ${tab === "gudang" ? "is-active" : ""}`} hidden={tab !== "gudang"}><MasterGudang /></div>}
        {visited.has("user") && <div className={`master-tab-panel ${tab === "user" ? "is-active" : ""}`} hidden={tab !== "user"}><MasterUser /></div>}
      </div>
    </div>
  );
}
