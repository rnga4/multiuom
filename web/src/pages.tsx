import { type FormEvent, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { rupiah, tanggal, type Me, type Product, type Receivable, type SaleDetail, type SaleRow, type StockRow } from "./lib";

// ---------- Riwayat + cetak ulang + void ----------
export function Riwayat({ me }: { me: Me }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<SaleRow[]>([]);
  const [detail, setDetail] = useState<SaleDetail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      api<SaleRow[]>(`/sales?q=${encodeURIComponent(q)}`)
        .then(setRows)
        .catch((err) => setError((err as Error).message));
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  async function load(id: string) {
    setBusy(true);
    setError("");
    try {
      setDetail(await api<SaleDetail>(`/sales/${id}`));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function voidSale() {
    if (!detail) return;
    const reason = window.prompt(`Void ${detail.invoiceNo}? Tulis alasannya:`);
    if (!reason) return;
    setBusy(true);
    setError("");
    try {
      await api(`/sales/${detail.id}/void`, { method: "POST", body: JSON.stringify({ reason }) });
      setRows((prev) => prev.map((r) => (r.id === detail.id ? { ...r, status: "void" } : r)));
      await load(detail.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const canVoid = me.role === "owner" || me.role === "admin";

  return (
    <main>
      {error && <div className="error">{error}</div>}
      <section className="left">
        <input autoFocus placeholder="Cari nomor nota atau nama pelanggan" value={q} onChange={(e) => setQ(e.target.value)} />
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
              <tr key={r.id} className={detail?.id === r.id ? "on" : ""} onClick={() => load(r.id)}>
                <td>{r.invoiceNo}</td>
                <td>{tanggal(r.soldAt)}</td>
                <td>{r.customer ?? "umum"}</td>
                <td className="num">{rupiah(r.total)}</td>
                <td>{r.status === "void" ? <span className="tag-void">VOID</span> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="muted">Tidak ada transaksi.</p>}
      </section>

      <section className="right">
        {!detail && <p className="muted">Pilih transaksi untuk melihat struk.</p>}
        {detail && (
          <div className="receipt">
            <h3>Struk</h3>
            <p className="muted">
              {detail.invoiceNo} · {tanggal(detail.soldAt)}
              {detail.status === "void" && " · VOID"}
            </p>
            {detail.items.map((l, i) => (
              <div className="rline" key={i}>
                <span>
                  {l.name} × {l.qty} {l.unit}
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
            <div className="rline">
              <b>Total</b>
              <b>{rupiah(detail.total)}</b>
            </div>
            {detail.payments.map((p, i) => (
              <div className="rline" key={i}>
                <span>Bayar ({p.method})</span>
                <span>{rupiah(p.amount)}</span>
              </div>
            ))}
            {detail.dueDate && detail.status === "completed" && (
              <p className="muted">Jatuh tempo {detail.dueDate}</p>
            )}
            <button onClick={() => window.print()}>Cetak</button>
            {canVoid && detail.status === "completed" && (
              <button className="danger" disabled={busy} onClick={voidSale}>
                Void transaksi
              </button>
            )}
          </div>
        )}
      </section>
    </main>
  );
}

// ---------- Piutang + terima cicilan ----------
export function Piutang() {
  const [rows, setRows] = useState<Receivable[]>([]);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const payIds = useRef<Record<string, string>>({});

  function load() {
    api<Receivable[]>("/receivables")
      .then(setRows)
      .catch((err) => setError((err as Error).message));
  }
  useEffect(load, []);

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
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const total = rows.reduce((n, r) => n + Number(r.outstanding), 0);

  return (
    <main className="single">
      <section className="left">
        <h3>
          Piutang <span className="muted">total {rupiah(total)}</span>
        </h3>
        {error && <div className="error">{error}</div>}
        {info && <p className="muted">{info}</p>}
        {!rows.length && <p className="muted">Tidak ada piutang.</p>}
        {rows.map((r) => (
          <PayRow key={r.saleId} r={r} onPay={pay} />
        ))}
      </section>
    </main>
  );
}

function PayRow({ r, onPay }: { r: Receivable; onPay: (r: Receivable, amount: string, method: string) => Promise<void> }) {
  const [amount, setAmount] = useState(r.outstanding);
  const [method, setMethod] = useState("cash");
  const [busy, setBusy] = useState(false);
  const telat = r.dueDate ? new Date(r.dueDate) < new Date(new Date().toDateString()) : false;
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
      <button disabled={busy || !Number(amount)}>{busy ? "…" : "Bayar"}</button>
    </form>
  );
}

// ---------- Stok: lihat + stok masuk/penyesuaian ----------
export function Stok({ me }: { me: Me }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [stock, setStock] = useState<StockRow[]>([]);
  const [productId, setProductId] = useState("");
  const [unitId, setUnitId] = useState("");
  const [qty, setQty] = useState("");
  const [type, setType] = useState<"opening" | "adjustment">("adjustment");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  function load() {
    Promise.all([api<Product[]>("/products?limit=100"), api<StockRow[]>("/stock")])
      .then(([p, s]) => {
        setProducts(p);
        setStock(s);
      })
      .catch((err) => setError((err as Error).message));
  }
  useEffect(load, []);

  const product = products.find((p) => p.id === productId);
  const stokProduk = stock.find((s) => s.name === product?.name);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const res = await api<{ stockAfter: string }>("/stock/adjustments", {
        method: "POST",
        body: JSON.stringify({ productUnitId: unitId, qty: Number(qty), type, note }),
      });
      setInfo(`Tersimpan. Stok sekarang ${res.stockAfter} ${product?.baseUnit ?? ""}.`);
      setQty("");
      setNote("");
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (me.role === "cashier") return <main className="single"><p className="muted">Stok hanya untuk gudang, admin, atau owner.</p></main>;

  return (
    <main>
      <section className="left">
        <h3>Stok</h3>
        {error && <div className="error">{error}</div>}
        {info && <p className="muted">{info}</p>}
        <table className="list">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Produk</th>
              <th className="num">Stok</th>
            </tr>
          </thead>
          <tbody>
            {stock.map((s) => (
              <tr key={s.sku}>
                <td>{s.sku}</td>
                <td>{s.name}</td>
                <td className="num">
                  {Number(s.qtyBase).toLocaleString("id-ID", { maximumFractionDigits: 4 })} {s.unit}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="right">
        <h3>Stok masuk / penyesuaian</h3>
        <form className="form" onSubmit={submit}>
          <label>
            Produk
            <select
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                const p = products.find((x) => x.id === e.target.value);
                setUnitId(p?.units.find((u) => u.unit === p.baseUnit)?.id ?? p?.units[0]?.id ?? "");
              }}
              required
            >
              <option value="">— pilih —</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} · {p.name}
                </option>
              ))}
            </select>
          </label>
          {product && (
            <p className="muted">
              stok sekarang {stokProduk ? Number(stokProduk.qtyBase).toLocaleString("id-ID", { maximumFractionDigits: 4 }) : 0}{" "}
              {product.baseUnit}
            </p>
          )}
          <label>
            Satuan
            <select value={unitId} onChange={(e) => setUnitId(e.target.value)} required disabled={!product}>
              {(product?.units ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.unit} (×{Number(u.conversion)} {product?.baseUnit})
                </option>
              ))}
            </select>
          </label>
          <label>
            Jenis
            <select value={type} onChange={(e) => setType(e.target.value as "opening" | "adjustment")}>
              <option value="adjustment">Penyesuaian (+ masuk, − keluar)</option>
              <option value="opening">Stok awal (hanya +)</option>
            </select>
          </label>
          <label>
            Qty (boleh minus untuk barang rusak/hilang)
            <input type="number" step="0.0001" value={qty} onChange={(e) => setQty(e.target.value)} required />
          </label>
          <label>
            Catatan
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="mis. kiriman supplier, barang pecah" required minLength={3} />
          </label>
          <button className="pay" disabled={busy || !productId || !unitId || !Number(qty) || note.trim().length < 3}>
            {busy ? "Menyimpan…" : "Simpan"}
          </button>
        </form>
      </section>
    </main>
  );
}
