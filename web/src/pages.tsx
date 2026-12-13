import { type FormEvent, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { rupiah, tanggal, type Me, type Product, type Receivable, type SaleDetail, type SaleRow, type StockRow, type Tier, type User, type UserForm, type Customer, type CustomerForm, type ProductForm, type ProductUnitForm } from "./lib";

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
    <div className="page">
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
            <button
              type="button"
              onClick={() => {
                const lines = [
                  `STRUK ${detail.invoiceNo}`,
                  `Waktu: ${tanggal(detail.soldAt)}${detail.status === "void" ? " [VOID]" : ""}`,
                  "---",
                  ...detail.items.map((l) => `${l.name} x ${l.qty} ${l.unit} = ${rupiah(l.lineTotal)}`),
                  "---",
                  `Subtotal: ${rupiah(detail.subtotal)}`,
                  ...(Number(detail.discount) > 0 ? [`Diskon: -${rupiah(detail.discount)}`] : []),
                  `Total: ${rupiah(detail.total)}`,
                  ...detail.payments.map((p) => `Bayar (${p.method}): ${rupiah(p.amount)}`),
                  ...(detail.dueDate && detail.status === "completed" ? [`Jatuh tempo: ${detail.dueDate}`] : []),
                ];
                navigator.clipboard?.writeText(lines.join("\n")).then(() => alert("Teks struk disalin ke clipboard.")).catch(() => {});
              }}
            >
              Salin Struk
            </button>
            <button onClick={() => window.print()}>Cetak</button>
            {canVoid && detail.status === "completed" && (
              <button className="danger" disabled={busy} onClick={voidSale}>
                Void transaksi
              </button>
            )}
          </div>
        )}
      </section>
    </div>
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
    <div className="page single">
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
    </div>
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
      <button type="button" disabled={busy} onClick={() => setAmount(r.outstanding)}>
        Lunasi
      </button>
      <button disabled={busy || !Number(amount)}>{busy ? "…" : "Bayar"}</button>
    </form>
  );
}

// ---------- Stok: lihat + stok masuk/penyesuaian ----------
type Warehouse = { id: string; code: string; name: string; address: string | null; isDefault: boolean; isActive: boolean };

function formatConvertedQty(qtyBaseStr: string, product?: Product): string | null {
  if (!product) return null;
  const qtyBase = Number(qtyBaseStr);
  if (!Number.isFinite(qtyBase) || qtyBase <= 0) return null;
  const altUnit = product.units.find((u) => u.unit !== product.baseUnit && Number(u.conversion) > 1);
  if (!altUnit) return null;
  const factor = Number(altUnit.conversion);
  if (!Number.isFinite(factor) || factor <= 0) return null;
  const converted = qtyBase / factor;
  return `${converted.toLocaleString("id-ID", { maximumFractionDigits: 2 })} ${altUnit.unit}`;
}

type StockMovementRow = {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  baseUnit: string;
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  qtyBase: string;
  movementType: string;
  refType: string | null;
  refId: string | null;
  note: string | null;
  occurredAt: string;
};

const MOVEMENT_LABELS: Record<string, string> = {
  opening: "Stok Awal",
  purchase_in: "Pembelian",
  sale_out: "Penjualan",
  return_in: "Retur Masuk",
  return_out: "Retur Keluar",
  transfer_in: "Transfer Masuk",
  transfer_out: "Transfer Keluar",
  adjustment: "Penyesuaian",
  opname: "Opname",
  void_reversal: "Void / Batal",
};

export function Stok({ me }: { me: Me }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState("");
  const [stock, setStock] = useState<StockRow[]>([]);
  const [filterQ, setFilterQ] = useState("");
  const [productId, setProductId] = useState("");
  const [unitId, setUnitId] = useState("");
  const [qty, setQty] = useState("");
  const [type, setType] = useState<"opening" | "adjustment">("adjustment");
  const [adjDirection, setAdjDirection] = useState<"in" | "out">("in");
  const [note, setNote] = useState("");
  const [fromWh, setFromWh] = useState("");
  const [toWh, setToWh] = useState("");
  const [tfProductId, setTfProductId] = useState("");
  const [tfUnitId, setTfUnitId] = useState("");
  const [tfQty, setTfQty] = useState("");
  const [tfNote, setTfNote] = useState("");
  const [movements, setMovements] = useState<StockMovementRow[]>([]);
  const [movProductId, setMovProductId] = useState("");
  const [movWarehouseId, setMovWarehouseId] = useState("");
  const [movType, setMovType] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  function loadWarehouses() {
    api<Warehouse[]>("/warehouses")
      .then((ws) => {
        setWarehouses(ws);
        const def = ws.find((w) => w.isDefault) ?? ws[0];
        if (def) {
          setFromWh((prev) => prev || def.id);
          const other = ws.find((w) => w.id !== def.id);
          if (other) setToWh((prev) => prev || other.id);
        }
      })
      .catch((err) => setError((err as Error).message));
  }

  function loadMovements(
    prodId = movProductId,
    whId = movWarehouseId,
    mType = movType,
  ) {
    const params = new URLSearchParams({ limit: "80" });
    if (prodId) params.set("productId", prodId);
    if (whId) params.set("warehouseId", whId);
    if (mType) params.set("type", mType);
    api<StockMovementRow[]>(`/stock/movements?${params.toString()}`)
      .then(setMovements)
      .catch((err) => setError((err as Error).message));
  }

  function load(whFilter = warehouseId) {
    const stockUrl = whFilter ? `/stock?warehouseId=${encodeURIComponent(whFilter)}` : "/stock";
    Promise.all([api<Product[]>("/products?limit=100"), api<StockRow[]>(stockUrl)])
      .then(([p, st]) => {
        setProducts(p);
        setStock(st);
      })
      .catch((err) => setError((err as Error).message));
  }
  useEffect(() => {
    loadWarehouses();
  }, []);
  useEffect(() => {
    loadMovements();
  }, []);
  useEffect(() => {
    load(warehouseId);
  }, [warehouseId]);

  const product = products.find((p) => p.id === productId);
  const stokProduk = stock.find((s) => s.sku === product?.sku);
  const [sourceStock, setSourceStock] = useState<StockRow[]>([]);

  useEffect(() => {
    if (!fromWh) {
      setSourceStock([]);
      return;
    }
    if (fromWh === warehouseId) {
      setSourceStock(stock);
      return;
    }
    api<StockRow[]>(`/stock?warehouseId=${encodeURIComponent(fromWh)}`)
      .then(setSourceStock)
      .catch(() => setSourceStock([]));
  }, [fromWh, warehouseId, stock]);

  const tfProduct = products.find((p) => p.id === tfProductId);
  const fromWhRow = tfProduct ? sourceStock.find((r) => r.sku === tfProduct.sku) : undefined;
  const fromWhAvailableBase = Number(fromWhRow?.qtyBase ?? 0);
  const tfSelectedUnit = tfProduct?.units.find((u) => u.id === tfUnitId);
  const tfRequestedBase = Number(tfQty || 0) * Number(tfSelectedUnit?.conversion ?? 1);
  const isOverStock = Boolean(fromWh && tfProductId && tfRequestedBase > fromWhAvailableBase);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const rawQty = Math.abs(Number(qty));
      const signedQty = type === "opening" ? rawQty : adjDirection === "out" ? -rawQty : rawQty;
      const res = await api<{ stockAfter: string }>("/stock/adjustments", {
        method: "POST",
        body: JSON.stringify({
          productUnitId: unitId,
          qty: signedQty,
          type,
          note,
          ...(warehouseId ? { warehouseId } : {}),
        }),
      });
      setInfo(`Tersimpan. Stok sekarang ${res.stockAfter} ${product?.baseUnit ?? ""}.`);
      setQty("");
      setNote("");
      load();
      loadMovements();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (me.role === "cashier") return <div className="page single"><p className="muted">Stok hanya untuk gudang, admin, atau owner.</p></div>;

  return (
    <div className="page">
      <section className="left">
        <h3>Stok</h3>
        {error && <div className="error">{error}</div>}
        {info && <p className="muted">{info}</p>}
        <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
          <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            <option value="">Semua Gudang</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} — {w.name}{w.isDefault ? " (Default)" : ""}
              </option>
            ))}
          </select>
          <input
            placeholder="Filter SKU atau nama produk..."
            value={filterQ}
            onChange={(e) => setFilterQ(e.target.value)}
          />
        </div>
        <table className="list">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Produk</th>
              <th className="num">Stok</th>
            </tr>
          </thead>
          <tbody>
            {stock
              .filter((row) => {
                const needle = filterQ.trim().toLowerCase();
                if (!needle) return true;
                return row.sku.toLowerCase().includes(needle) || row.name.toLowerCase().includes(needle);
              })
              .map((row) => (
                <tr
                  key={row.sku}
                  className={product?.sku === row.sku ? "on" : ""}
                  style={{ cursor: "pointer" }}
                  onClick={() => {
                    const matched = products.find((p) => p.sku === row.sku);
                    if (matched) {
                      const defUnitId = matched.units.find((u) => u.unit === matched.baseUnit)?.id ?? matched.units[0]?.id ?? "";
                      setProductId(matched.id);
                      setUnitId(defUnitId);
                      setTfProductId(matched.id);
                      setTfUnitId(defUnitId);
                    }
                  }}
                >
                  <td>{row.sku}</td>
                  <td>{row.name}</td>
                  <td className="num">
                    {Number(row.qtyBase).toLocaleString("id-ID", { maximumFractionDigits: 4 })} {row.unit}
                    {(() => {
                      const converted = formatConvertedQty(row.qtyBase, products.find((p) => p.sku === row.sku));
                      return converted ? <div className="muted" style={{ fontSize: "0.85em" }}>≈ {converted}</div> : null;
                    })()}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>

        <h3 style={{ marginTop: 24 }}>Riwayat Mutasi / Kartu Stok</h3>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <select
            value={movProductId}
            onChange={(e) => {
              const nextProd = e.target.value;
              setMovProductId(nextProd);
              loadMovements(nextProd, movWarehouseId, movType);
            }}
          >
            <option value="">Semua Produk</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.sku} — {p.name}
              </option>
            ))}
          </select>
          <select
            value={movWarehouseId}
            onChange={(e) => {
              const nextWh = e.target.value;
              setMovWarehouseId(nextWh);
              loadMovements(movProductId, nextWh, movType);
            }}
          >
            <option value="">Semua Gudang</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} — {w.name}
              </option>
            ))}
          </select>
          <select
            value={movType}
            onChange={(e) => {
              const nextType = e.target.value;
              setMovType(nextType);
              loadMovements(movProductId, movWarehouseId, nextType);
            }}
          >
            <option value="">Semua Jenis</option>
            {Object.entries(MOVEMENT_LABELS).map(([k, lbl]) => (
              <option key={k} value={k}>
                {lbl}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => loadMovements()}>
            Muat Ulang
          </button>
        </div>

        <table className="list">
          <thead>
            <tr>
              <th>Waktu</th>
              <th>Gudang</th>
              <th>Produk</th>
              <th>Jenis</th>
              <th>Perubahan</th>
              <th>Catatan</th>
            </tr>
          </thead>
          <tbody>
            {movements.map((m) => {
              const num = Number(m.qtyBase);
              const signedStr = `${num > 0 ? "+" : ""}${num.toLocaleString("id-ID", { maximumFractionDigits: 4 })} ${m.baseUnit}`;
              return (
                <tr key={m.id}>
                  <td className="muted">
                    {new Date(m.occurredAt).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" })}
                  </td>
                  <td><b>{m.warehouseCode}</b></td>
                  <td>{m.sku} — {m.productName}</td>
                  <td>{MOVEMENT_LABELS[m.movementType] ?? m.movementType}</td>
                  <td><b>{signedStr}</b></td>
                  <td className="muted">{m.note || (m.refType ? `${m.refType}` : "—")}</td>
                </tr>
              );
            })}
            {movements.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">Belum ada data mutasi stok.</td>
              </tr>
            )}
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
          {type === "adjustment" && (
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className={adjDirection === "in" ? "on" : ""}
                onClick={() => setAdjDirection("in")}
              >
                + Stok Masuk
              </button>
              <button
                type="button"
                className={adjDirection === "out" ? "on" : ""}
                onClick={() => setAdjDirection("out")}
              >
                − Rusak / Hilang
              </button>
            </div>
          )}
          <label>
            Qty ({type === "opening" ? "stok awal" : adjDirection === "out" ? "jumlah keluar" : "jumlah masuk"})
            <input
              type="number"
              step="0.0001"
              min="0.0001"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              required
            />
          </label>
          <label>
            Catatan
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="mis. kiriman supplier, barang pecah" required minLength={3} />
          </label>
          <label>
            Gudang Target (opsional, kosong = default)
            <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              <option value="">Gudang Default</option>
              {warehouses
                .filter((w) => w.isActive)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
            </select>
          </label>
          <button className="pay" disabled={busy || !productId || !unitId || !Number(qty) || note.trim().length < 3}>
            {busy ? "Menyimpan…" : "Simpan"}
          </button>
        </form>

        <h3 style={{ marginTop: 20 }}>Transfer stok antar-gudang</h3>
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            setError("");
            setInfo("");
            setBusy(true);
            try {
              const res = await api<{ qtyBase: string; fromAfter: string; toAfter: string }>("/stock/transfers", {
                method: "POST",
                body: JSON.stringify({
                  fromWarehouseId: fromWh,
                  toWarehouseId: toWh,
                  productUnitId: tfUnitId,
                  qty: Number(tfQty),
                  note: tfNote.trim() || undefined,
                }),
              });
              setInfo(`Transfer ${res.qtyBase} sukses (asal: ${res.fromAfter}, tujuan: ${res.toAfter}).`);
              setTfQty("");
              setTfNote("");
              load(warehouseId);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Dari Gudang
            <select value={fromWh} onChange={(e) => setFromWh(e.target.value)} required>
              <option value="">— pilih —</option>
              {warehouses
                .filter((w) => w.isActive)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Ke Gudang
            <select value={toWh} onChange={(e) => setToWh(e.target.value)} required>
              <option value="">— pilih —</option>
              {warehouses
                .filter((w) => w.isActive && w.id !== fromWh)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Produk
            <select
              value={tfProductId}
              onChange={(e) => {
                setTfProductId(e.target.value);
                const p = products.find((x) => x.id === e.target.value);
                setTfUnitId(p?.units.find((u) => u.unit === p.baseUnit)?.id ?? p?.units[0]?.id ?? "");
              }}
              required
            >
              <option value="">— pilih —</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} — {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Satuan &amp; Jumlah
            <div style={{ display: "flex", gap: 8 }}>
              <select value={tfUnitId} onChange={(e) => setTfUnitId(e.target.value)} required>
                {(products.find((p) => p.id === tfProductId)?.units ?? []).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.unit}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="any"
                min="0.0001"
                placeholder="0"
                value={tfQty}
                onChange={(e) => setTfQty(e.target.value)}
                required
              />
            </div>
          </label>
          <label>
            Catatan (opsional)
            <input
              placeholder="Contoh: Kirim stok ke cabang"
              value={tfNote}
              onChange={(e) => setTfNote(e.target.value)}
            />
          </label>
          {fromWh && tfProductId && (
            <div className="muted" style={{ fontSize: "0.9em" }}>
              Stok gudang asal: <b>{fromWhAvailableBase.toLocaleString("id-ID", { maximumFractionDigits: 4 })} {tfProduct?.baseUnit ?? ""}</b>
              {isOverStock && <span className="tag-late"> melebihi stok asal</span>}
            </div>
          )}
          <button
            className="pay"
            disabled={busy || !fromWh || !toWh || fromWh === toWh || !tfProductId || !tfUnitId || !Number(tfQty) || isOverStock}
          >
            {busy ? "Memproses…" : "Transfer Stok"}
          </button>
        </form>
      </section>
    </div>
  );
}

// =====================================================================
// Master Data: Produk
// =====================================================================

export function MasterProduk() {
  const [products, setProducts] = useState<Product[]>([]);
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
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSku, setEditSku] = useState("");
  const [editName, setEditName] = useState("");
  const [editMinStock, setEditMinStock] = useState(0);

  useEffect(() => {
    Promise.all([
      api<Product[]>("/products?limit=100"),
      api<{ id: string; code: string; name: string }[]>("/units"),
      api<Tier[]>("/price-tiers"),
    ])
      .then(([p, u, t]) => {
        setProducts(p);
        setUnitOptions(u);
        setTierOptions(t);
      })
      .catch((err) => setError((err as Error).message));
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
  }

  function removeUnit(index: number) {
    setForm((prev) => {
      const next = [...prev.units];
      next.splice(index, 1);
      return { ...prev, units: next };
    });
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
      setForm({ sku: "", name: "", baseUnit: "", minStock: 0, costPrice: 0, units: [] });
      const p = await api<Product[]>("/products?limit=100");
      setProducts(p);
    } catch (err) {
      setError((err as Error).message);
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
      await refreshProducts();
    } catch (err) {
      setError((err as Error).message);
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
      await refreshProducts();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      {error && <div className="error">{error}</div>}
      {info && <p className="muted">{info}</p>}

      <section className="left">
        <h3>Daftar Produk</h3>
        <table className="list">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Nama</th>
              <th>Dasar</th>
              <th className="num">Satuan</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) =>
              editingId === p.id ? (
                <tr key={p.id}>
                  <td colSpan={5}>
                    <form className="form" onSubmit={(e) => saveEditProduct(e, p)}>
                      <label>
                        SKU
                        <input value={editSku} onChange={(e) => setEditSku(e.target.value)} required />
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
                  <td>{p.sku}</td>
                  <td>{p.name}</td>
                  <td>{p.baseUnit}</td>
                  <td className="num">{p.units.length}</td>
                  <td>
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
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
        {!products.length && <p className="muted">Belum ada produk.</p>}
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

          <h4>Satuan & Harga Awal</h4>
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
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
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
    const p = await api<Product[]>("/products?limit=200");
    setProducts(p);
  }

  useEffect(() => {
    loadProducts();
  }, []);

  const product = products.find((p) => p.id === selectedProductId);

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

  function getPrice(unitId: string, tier: string): { tier: string; minQty: number; price: number } | undefined {
    return editedPrices.get(unitId)?.find((p) => p.tier === tier);
  }

  function setPriceValue(unitId: string, tier: string, key: "tier" | "minQty" | "price", value: string | number) {
    const arr = editedPrices.get(unitId) ?? [];
    const idx = arr.findIndex((p) => p.tier === tier);
    if (idx < 0) return;
    const current = arr[idx];
    if (!current) return;
    const next = new Map(editedPrices);
    const nextArr = [...arr];
    if (key === "tier") {
      const newTier = value as string;
      // Jika tier baru sudah ada di unit ini, skip (hindari duplikat)
      if (nextArr.some((p, i) => i !== idx && p.tier === newTier)) return;
      nextArr[idx] = { ...current, tier: newTier };
    } else {
      nextArr[idx] = { ...current, [key]: value };
    }
    next.set(unitId, nextArr);
    setEditedPrices(next);
  }

  function addPrice(unitId: string) {
    const arr = editedPrices.get(unitId) ?? [];
    const next = new Map(editedPrices);
    next.set(unitId, [...arr, { tier: "", minQty: 1, price: 0 }]);
    setEditedPrices(next);
  }

  function removePrice(unitId: string, tier: string) {
    const arr = editedPrices.get(unitId) ?? [];
    const next = new Map(editedPrices);
    next.set(unitId, arr.filter((p) => p.tier !== tier));
    setEditedPrices(next);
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
      loadProducts();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      {error && <div className="error">{error}</div>}
      {info && <p className="muted">{info}</p>}

      <section className="left">
        <h3>Pilih Produk</h3>
        <label>
          Cari / pilih produk
          <select
            value={selectedProductId}
            onChange={(e) => setSelectedProductId(e.target.value)}
          >
            <option value="">— pilih produk —</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.sku} · {p.name}
              </option>
            ))}
          </select>
        </label>
        {!products.length && <p className="muted">Belum ada produk.</p>}
      </section>

      <section className="right">
        {!product ? (
          <p className="muted">Pilih produk untuk mengedit harga.</p>
        ) : (
          <>
            <h3>Ubah Harga: {product.name}</h3>
            <p className="muted">SKU: {product.sku} · Dasar: {product.baseUnit}</p>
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
                      {u.isDefaultSale && <span className="tag-void">default jual</span>}
                      {u.isDefaultPurchase && <span className="tag-void">default beli</span>}
                    </div>
                    <table className="list">
                      <thead>
                        <tr>
                          <th>Tingkat</th>
                          <th className="num">Min Qty</th>
                          <th className="num">Harga</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {prices.length > 0 ? (
                          prices.map((pr) => (
                            <tr key={pr.tier}>
                              <td>
                                <select
                                  value={pr.tier}
                                  onChange={(e) => setPriceValue(u.id, pr.tier, "tier", e.target.value)}
                                >
                                  <option value="">— pilih —</option>
                                  {tiers.map((t) => (
                                    <option key={t.code} value={t.code}>{t.code}</option>
                                  ))}
                                </select>
                              </td>
                              <td className="num">
                                <input
                                  type="number"
                                  min="1"
                                  value={String(pr.minQty)}
                                  onChange={(e) => setPriceValue(u.id, pr.tier, "minQty", Number(e.target.value) || 1)}
                                />
                              </td>
                              <td className="num">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={String(pr.price)}
                                  onChange={(e) => setPriceValue(u.id, pr.tier, "price", Number(e.target.value) || 0)}
                                />
                              </td>
                              <td>
                                <button type="button" onClick={() => removePrice(u.id, pr.tier)} className="danger small">
                                  ×
                                </button>
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={4} className="muted">Belum ada harga.</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                    <button type="button" onClick={() => addPrice(u.id)}>+ Harga</button>
                  </div>
                );
              })}
              <button
                className="pay"
                disabled={busy}
                onClick={(e) => { e.preventDefault(); savePrices(); }}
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
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  async function refreshCustomers() {
    const c = await api<Customer[]>("/customers");
    setCustomers(c);
  }

  useEffect(() => {
    Promise.all([
      api<Customer[]>("/customers"),
      api<Tier[]>("/price-tiers"),
    ])
      .then(([c, t]) => {
        setCustomers(c);
        setTiers(t);
      })
      .catch((err) => setError((err as Error).message));
  }, []);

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
      await refreshCustomers();
    } catch (err) {
      setError((err as Error).message);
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
      setForm({ name: "", phone: "", tier: "", creditLimit: 0, paymentTermDays: 0 });
      await refreshCustomers();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      {error && <div className="error">{error}</div>}
      {info && <p className="muted">{info}</p>}

      <section className="left">
        <h3>Daftar Pelanggan</h3>
        <table className="list">
          <thead>
            <tr>
              <th>Nama</th>
              <th>Telepon</th>
              <th>Tingkat</th>
              <th className="num">Limit Piutang</th>
              <th className="num">Tempo (hari)</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {customers.map((c) => (
              editingId === c.id ? (
                <tr key={c.id}>
                  <td colSpan={6}>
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
                  <td>{c.name}</td>
                  <td>{c.phone ?? "—"}</td>
                  <td>{c.tier ?? "—"}</td>
                  <td className="num">{rupiah(c.creditLimit)}</td>
                  <td className="num">{c.paymentTermDays}</td>
                  <td>
                    <button type="button" disabled={busy} onClick={() => startEdit(c)}>
                      Edit
                    </button>
                  </td>
                </tr>
              )
            ))}
          </tbody>
        </table>
        {!customers.length && <p className="muted">Belum ada pelanggan.</p>}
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
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  async function refreshUsers() {
    const u = await api<User[]>("/users");
    setUsers(u);
  }

  useEffect(() => {
    refreshUsers().catch((err) => setError((err as Error).message));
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
      await refreshUsers();
    } catch (err) {
      setError((err as Error).message);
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
      await refreshUsers();
    } catch (err) {
      setError((err as Error).message);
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
      setForm({ email: "", name: "", password: "", role: "cashier" });
      await refreshUsers();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      {error && <div className="error">{error}</div>}
      {info && <p className="muted">{info}</p>}

      <section className="left">
        <h3>Daftar Akun</h3>
        <table className="list">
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
            {users.map((u) => (
              editingId === u.id ? (
                <tr key={u.id}>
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
                  <td>{u.name}</td>
                  <td>{u.email}</td>
                  <td>{u.role}</td>
                  <td>{u.is_active ? "Ya" : "Tidak"}</td>
                  <td>
                    <button type="button" disabled={busy} onClick={() => startEdit(u)}>
                      Edit
                    </button>
                    <button type="button" disabled={busy} onClick={() => toggleActive(u)}>
                      {u.is_active ? "Nonaktifkan" : "Aktifkan"}
                    </button>
                  </td>
                </tr>
              )
            ))}
          </tbody>
        </table>
        {!users.length && <p className="muted">Belum ada akun.</p>}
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
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  function load() {
    api<Warehouse[]>("/warehouses")
      .then(setRows)
      .catch((err) => setError((err as Error).message));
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
      setCode("");
      setName("");
      setAddress("");
      setIsDefault(false);
      load();
    } catch (err) {
      setError((err as Error).message);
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
      load();
    } catch (err) {
      setError((err as Error).message);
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
      setEditingId(null);
      load();
    } catch (err) {
      setError((err as Error).message);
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
      if (editingId === w.id && !nextActive) setEditingId(null);
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <section className="left">
        <h3>Daftar Gudang</h3>
        {error && <div className="error">{error}</div>}
        {info && <p className="muted">{info}</p>}
        <table className="list">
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
            {rows.map((w) => (
              <tr key={w.id}>
                <td><b>{w.code}</b></td>
                <td>{w.name}</td>
                <td className="muted">{w.address || "—"}</td>
                <td>
                  {w.isDefault ? "Default" : w.isActive ? "Aktif" : "Nonaktif"}
                </td>
                <td>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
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
          <form className="form" onSubmit={saveEdit} style={{ marginTop: 18 }}>
            <h4>Edit Gudang</h4>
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
            <div style={{ display: "flex", gap: 8 }}>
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

  const tabs: [string, string][] = [
    ["produk", "Produk"],
    ["harga", "Harga"],
    ["pelanggan", "Pelanggan"],
    ["gudang", "Gudang"],
    ["user", "Akun"],
  ];

  return (
    <div>
      <nav className="sub-tabs">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            className={tab === id ? "on" : ""}
            onClick={() => setTab(id as "produk" | "harga" | "pelanggan" | "gudang" | "user")}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "produk" && <MasterProduk />}
      {tab === "harga" && <MasterHarga />}
      {tab === "pelanggan" && <MasterPelanggan />}
      {tab === "gudang" && <MasterGudang />}
      {tab === "user" && <MasterUser />}
    </div>
  );
}
