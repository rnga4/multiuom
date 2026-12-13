import { type FormEvent, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { Me, Product, StockRow } from "./lib";

type Warehouse = { id: string; code: string; name: string; address: string | null; isDefault: boolean; isActive: boolean };

type Movement = {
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

const fmt = (n: number, d = 4) => n.toLocaleString("id-ID", { maximumFractionDigits: d });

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

const REF_LABELS: Record<string, string> = {
  sale: "Nota penjualan",
  purchase: "Pembelian supplier",
  stock_transfer: "Transfer stok",
};

type Status = "out" | "low" | "ok";
const STATUS_LABEL: Record<Status, string> = { out: "Habis", low: "Menipis", ok: "Aman" };

/** batas minimum berlaku untuk total semua gudang, jadi "menipis" hanya dinilai di tampilan semua gudang */
function statusOf(row: StockRow, perWarehouse: boolean): Status {
  const q = Number(row.qtyBase);
  const min = Number(row.minStock);
  if (q <= 0) return "out";
  if (!perWarehouse && min > 0 && q <= min) return "low";
  return "ok";
}

/** "≈ 3 sak" dari satuan besar terbesar yang masih muat */
function bigText(row: StockRow): string | null {
  const q = Number(row.qtyBase);
  const u = (row.bigUnits ?? []).find((b) => q >= Number(b.conversion));
  return u ? `≈ ${fmt(q / Number(u.conversion), 1)} ${u.unit}` : null;
}

const baseUnitOf = (p: Product) => p.units.find((u) => u.unit === p.baseUnit) ?? p.units[0];

/** stok per produk di satu gudang (null = belum dimuat / semua gudang) */
function useStockMap(whId: string) {
  const [map, setMap] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    if (!whId) {
      setMap(null);
      return;
    }
    let live = true;
    setMap(null);
    api<StockRow[]>(`/stock?warehouseId=${encodeURIComponent(whId)}`)
      .then((rows) => {
        if (!live) return;
        const m: Record<string, number> = {};
        for (const r of rows) m[r.productId] = Number(r.qtyBase);
        setMap(m);
      })
      .catch(() => {
        if (live) setMap({});
      });
    return () => {
      live = false;
    };
  }, [whId]);
  return map;
}

async function fetchProduct(row: StockRow): Promise<Product | null> {
  const list = await api<Product[]>(`/products?limit=10&q=${encodeURIComponent(row.sku)}`);
  return list.find((p) => p.id === row.productId) ?? null;
}

// ---------- komponen kecil ----------

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className="stk-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="stk-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="stk-modal-head">
          <h3>{title}</h3>
          <button type="button" className="stk-x" onClick={onClose} aria-label="Tutup">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** cari produk lewat server (nama, SKU, atau barcode), tidak terbatas 100 produk pertama */
function ProductPicker({ value, onPick, autoFocus }: { value: Product | null; onPick: (p: Product | null) => void; autoFocus?: boolean }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Product[]>([]);

  useEffect(() => {
    if (value || !q.trim()) {
      setResults([]);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      api<Product[]>(`/products?limit=8&q=${encodeURIComponent(q.trim())}`)
        .then((r) => {
          if (live) setResults(r);
        })
        .catch(() => {
          if (live) setResults([]);
        });
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, value]);

  if (value) {
    return (
      <div className="chip">
        <span>
          <b>{value.sku}</b> · {value.name}
        </span>
        <button type="button" onClick={() => onPick(null)} aria-label="Ganti produk">
          ×
        </button>
      </div>
    );
  }
  return (
    <div className="stk-picker">
      <input
        autoFocus={autoFocus}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Cari nama, SKU, atau barcode"
      />
      {results.length > 0 && (
        <div className="dropdown">
          {results.map((p) => (
            <button
              type="button"
              key={p.id}
              onClick={() => {
                onPick(p);
                setQ("");
              }}
            >
              <b>{p.sku}</b> · {p.name}
            </button>
          ))}
        </div>
      )}
      {q.trim() && results.length === 0 && <small className="muted">Ketik untuk mencari…</small>}
    </div>
  );
}

// ---------- modal: stok masuk / koreksi ----------

function AdjustModal({
  product: initial,
  warehouses,
  defaultWhId,
  onClose,
  onDone,
}: {
  product: Product | null;
  warehouses: Warehouse[];
  defaultWhId: string;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [product, setProduct] = useState<Product | null>(initial);
  const [unitId, setUnitId] = useState(initial ? (baseUnitOf(initial)?.id ?? "") : "");
  const [mode, setMode] = useState<"in" | "out" | "opening">("in");
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const [whId, setWhId] = useState(defaultWhId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const stockMap = useStockMap(whId);

  const unit = product?.units.find((u) => u.id === unitId);
  const current = product && stockMap ? (stockMap[product.id] ?? 0) : null;
  const qtyNum = Number(qty) || 0;
  const delta = (mode === "out" ? -1 : 1) * qtyNum * Number(unit?.conversion ?? 1);
  const after = current === null ? null : current + delta;
  const negative = after !== null && after < 0;
  const wh = warehouses.find((w) => w.id === whId);

  const noteChips =
    mode === "in"
      ? ["Kiriman supplier", "Retur dari pelanggan", "Selisih hitung"]
      : mode === "out"
        ? ["Barang pecah", "Barang rusak", "Barang hilang", "Selisih hitung"]
        : ["Stok awal"];

  function pick(p: Product | null) {
    setProduct(p);
    setUnitId(p ? (baseUnitOf(p)?.id ?? "") : "");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!product || !unitId) return;
    setBusy(true);
    setError("");
    try {
      const res = await api<{ stockAfter: string }>("/stock/adjustments", {
        method: "POST",
        body: JSON.stringify({
          productUnitId: unitId,
          qty: mode === "out" ? -qtyNum : qtyNum,
          type: mode === "opening" ? "opening" : "adjustment",
          note: note.trim(),
          ...(whId ? { warehouseId: whId } : {}),
        }),
      });
      onDone(`Tersimpan. Stok ${product.name}${wh ? ` di ${wh.code}` : ""} sekarang ${fmt(Number(res.stockAfter))} ${product.baseUnit}.`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Stok masuk / koreksi" onClose={onClose}>
      <form className="stk-form" onSubmit={submit}>
        <div className="stk-field">
          <span>Produk</span>
          <ProductPicker value={product} onPick={pick} autoFocus />
        </div>

        <div className="stk-seg" role="group" aria-label="Jenis perubahan">
          <button type="button" className={mode === "in" ? "on" : ""} onClick={() => setMode("in")}>
            + Stok masuk
          </button>
          <button type="button" className={mode === "out" ? "on" : ""} onClick={() => setMode("out")}>
            − Rusak / hilang
          </button>
          <button type="button" className={mode === "opening" ? "on" : ""} onClick={() => setMode("opening")}>
            Stok awal
          </button>
        </div>

        <div className="stk-two">
          <label className="stk-field">
            <span>Jumlah</span>
            <input type="number" step="any" min="0.0001" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="0" required />
          </label>
          <label className="stk-field">
            <span>Satuan</span>
            <select value={unitId} onChange={(e) => setUnitId(e.target.value)} disabled={!product} required>
              {(product?.units ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.unit}
                  {Number(u.conversion) !== 1 ? ` (×${Number(u.conversion)} ${product?.baseUnit})` : ""}
                </option>
              ))}
            </select>
          </label>
        </div>

        {warehouses.length > 1 ? (
          <label className="stk-field">
            <span>Gudang</span>
            <select value={whId} onChange={(e) => setWhId(e.target.value)}>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} — {w.name}
                  {w.isDefault ? " (Default)" : ""}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <label className="stk-field">
          <span>Catatan</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="mis. kiriman supplier, barang pecah" required minLength={3} />
        </label>
        <div className="stk-notechips">
          {noteChips.map((c) => (
            <button type="button" key={c} onClick={() => setNote(c)}>
              {c}
            </button>
          ))}
        </div>

        {product && current !== null && (
          <div className={negative ? "stk-preview is-bad" : "stk-preview"}>
            <span>
              Stok {wh?.code ?? "saat ini"}: <b>{fmt(current)}</b> {product.baseUnit}
            </span>
            {qtyNum > 0 && (
              <span>
                → setelah: <b>{fmt(after ?? 0)}</b> {product.baseUnit}
              </span>
            )}
            {negative && <span>Stok tidak boleh minus.</span>}
          </div>
        )}

        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        <button className="pay" disabled={busy || !product || !unitId || qtyNum <= 0 || note.trim().length < 3 || negative}>
          {busy ? "Menyimpan…" : "Simpan"}
        </button>
      </form>
    </Modal>
  );
}

// ---------- modal: transfer antar-gudang ----------

function TransferModal({
  product: initial,
  warehouses,
  defaultFromId,
  onClose,
  onDone,
}: {
  product: Product | null;
  warehouses: Warehouse[];
  defaultFromId: string;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [product, setProduct] = useState<Product | null>(initial);
  const [unitId, setUnitId] = useState(initial ? (baseUnitOf(initial)?.id ?? "") : "");
  const [fromId, setFromId] = useState(defaultFromId);
  const [toId, setToId] = useState(() => warehouses.find((w) => w.id !== defaultFromId)?.id ?? "");
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fromMap = useStockMap(fromId);

  const unit = product?.units.find((u) => u.id === unitId);
  const available = product && fromMap ? (fromMap[product.id] ?? 0) : null;
  const qtyNum = Number(qty) || 0;
  const requested = qtyNum * Number(unit?.conversion ?? 1);
  const over = available !== null && requested > available;
  const from = warehouses.find((w) => w.id === fromId);
  const to = warehouses.find((w) => w.id === toId);

  function pick(p: Product | null) {
    setProduct(p);
    setUnitId(p ? (baseUnitOf(p)?.id ?? "") : "");
  }

  function swap() {
    setFromId(toId);
    setToId(fromId);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!product || !unitId) return;
    setBusy(true);
    setError("");
    try {
      const res = await api<{ qtyBase: string; fromAfter: string; toAfter: string }>("/stock/transfers", {
        method: "POST",
        body: JSON.stringify({
          fromWarehouseId: fromId,
          toWarehouseId: toId,
          productUnitId: unitId,
          qty: qtyNum,
          note: note.trim() || undefined,
        }),
      });
      onDone(
        `Transfer ${product.name} ${fmt(Number(res.qtyBase))} ${product.baseUnit} berhasil: ${from?.code} jadi ${fmt(Number(res.fromAfter))}, ${to?.code} jadi ${fmt(Number(res.toAfter))}.`,
      );
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  if (warehouses.length < 2) {
    return (
      <Modal title="Transfer stok antar-gudang" onClose={onClose}>
        <p className="muted">Transfer butuh minimal 2 gudang aktif. Tambahkan gudang di menu Master → Gudang.</p>
      </Modal>
    );
  }

  return (
    <Modal title="Transfer stok antar-gudang" onClose={onClose}>
      <form className="stk-form" onSubmit={submit}>
        <div className="stk-field">
          <span>Produk</span>
          <ProductPicker value={product} onPick={pick} autoFocus />
        </div>

        <div className="stk-route">
          <label className="stk-field">
            <span>Dari</span>
            <select value={fromId} onChange={(e) => setFromId(e.target.value)} required>
              {warehouses
                .filter((w) => w.id !== toId)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
            </select>
          </label>
          <button type="button" className="stk-swap" onClick={swap} aria-label="Tukar gudang asal dan tujuan" title="Tukar">
            ⇄
          </button>
          <label className="stk-field">
            <span>Ke</span>
            <select value={toId} onChange={(e) => setToId(e.target.value)} required>
              {warehouses
                .filter((w) => w.id !== fromId)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}
                  </option>
                ))}
            </select>
          </label>
        </div>

        <div className="stk-two">
          <label className="stk-field">
            <span>Jumlah</span>
            <input type="number" step="any" min="0.0001" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="0" required />
          </label>
          <label className="stk-field">
            <span>Satuan</span>
            <select value={unitId} onChange={(e) => setUnitId(e.target.value)} disabled={!product} required>
              {(product?.units ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.unit}
                  {Number(u.conversion) !== 1 ? ` (×${Number(u.conversion)} ${product?.baseUnit})` : ""}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="stk-field">
          <span>Catatan (opsional)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="mis. kirim ke toko cabang" />
        </label>

        {product && available !== null && (
          <div className={over ? "stk-preview is-bad" : "stk-preview"}>
            <span>
              Stok di {from?.code}: <b>{fmt(available)}</b> {product.baseUnit}
            </span>
            {over && <span>Jumlah melebihi stok gudang asal.</span>}
          </div>
        )}

        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        <button className="pay" disabled={busy || !product || !unitId || !fromId || !toId || fromId === toId || qtyNum <= 0 || over}>
          {busy ? "Memproses…" : "Transfer Stok"}
        </button>
      </form>
    </Modal>
  );
}

// ---------- halaman ----------

export function Stok({ me }: { me: Me }) {
  if (me.role === "cashier") {
    return (
      <div className="page single">
        <p className="muted">Stok hanya untuk gudang, admin, atau owner.</p>
      </div>
    );
  }
  return <StokPage />;
}

type ModalState = { kind: "adjust" | "transfer"; product: Product | null } | null;

function StokPage() {
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [whId, setWhId] = useState("");
  const [rows, setRows] = useState<StockRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"all" | "low" | "out">("all");
  const [shown, setShown] = useState(100);
  const [view, setView] = useState<"daftar" | "kartu">("daftar");
  const [modal, setModal] = useState<ModalState>(null);
  const [info, setInfo] = useState("");
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  const [movements, setMovements] = useState<Movement[]>([]);
  const [movLoading, setMovLoading] = useState(false);
  const [movProduct, setMovProduct] = useState<Product | null>(null);
  const [movWh, setMovWh] = useState("");
  const [movType, setMovType] = useState("");
  const [movLimit, setMovLimit] = useState(80);

  const activeWh = useMemo(() => warehouses.filter((w) => w.isActive), [warehouses]);
  const defaultWh = activeWh.find((w) => w.isDefault) ?? activeWh[0];
  const perWh = whId !== "";

  useEffect(() => {
    api<Warehouse[]>("/warehouses")
      .then(setWarehouses)
      .catch((err) => setError((err as Error).message));
  }, []);

  useEffect(() => {
    let live = true;
    setLoading(true);
    api<StockRow[]>(whId ? `/stock?warehouseId=${encodeURIComponent(whId)}` : "/stock")
      .then((r) => {
        if (live) setRows(r);
      })
      .catch((err) => {
        if (live) setError((err as Error).message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [whId, reloadKey]);

  useEffect(() => {
    if (view !== "kartu") return;
    const params = new URLSearchParams({ limit: String(movLimit) });
    if (movProduct) params.set("productId", movProduct.id);
    if (movWh) params.set("warehouseId", movWh);
    if (movType) params.set("type", movType);
    let live = true;
    setMovLoading(true);
    api<Movement[]>(`/stock/movements?${params.toString()}`)
      .then((r) => {
        if (live) setMovements(r);
      })
      .catch((err) => {
        if (live) setError((err as Error).message);
      })
      .finally(() => {
        if (live) setMovLoading(false);
      });
    return () => {
      live = false;
    };
  }, [view, movProduct, movWh, movType, movLimit, reloadKey]);

  useEffect(() => {
    if (!info) return;
    const t = setTimeout(() => setInfo(""), 7000);
    return () => clearTimeout(t);
  }, [info]);

  const counts = useMemo(() => {
    let low = 0;
    let out = 0;
    for (const r of rows) {
      const s = statusOf(r, perWh);
      if (s === "out") out++;
      else if (s === "low") low++;
    }
    return { all: rows.length, low, out };
  }, [rows, perWh]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (needle && !r.sku.toLowerCase().includes(needle) && !r.name.toLowerCase().includes(needle)) return false;
      if (status === "all") return true;
      return statusOf(r, perWh) === (status === "out" ? "out" : "low");
    });
  }, [rows, q, status, perWh]);

  async function openModal(kind: "adjust" | "transfer", row?: StockRow) {
    setError("");
    let product: Product | null = null;
    if (row) {
      try {
        product = await fetchProduct(row);
      } catch (err) {
        setError((err as Error).message);
        return;
      }
      if (!product) {
        setError("Produk tidak ditemukan.");
        return;
      }
    }
    setModal({ kind, product });
  }

  async function openCard(row: StockRow) {
    setError("");
    try {
      const p = await fetchProduct(row);
      if (!p) {
        setError("Produk tidak ditemukan.");
        return;
      }
      setMovProduct(p);
      setMovWh(whId);
      setMovLimit(80);
      setView("kartu");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function done(msg: string) {
    setModal(null);
    setInfo(msg);
    setReloadKey((k) => k + 1);
  }

  return (
    <div className="page single">
      <section className="stk">
        <div className="stk-head">
          <div>
            <h2>Stok</h2>
            <small className="muted">{perWh ? "Stok di gudang terpilih" : "Total stok semua gudang"}</small>
          </div>
          <div className="stk-head-actions">
            <button type="button" className="pay" onClick={() => void openModal("adjust")}>
              + Stok masuk / koreksi
            </button>
            <button type="button" onClick={() => void openModal("transfer")}>
              ⇄ Transfer
            </button>
          </div>
        </div>

        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        {info && (
          <div className="stk-info" role="status">
            {info}
          </div>
        )}

        <div className="stk-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={view === "daftar"} className={view === "daftar" ? "on" : ""} onClick={() => setView("daftar")}>
            Daftar Stok
          </button>
          <button type="button" role="tab" aria-selected={view === "kartu"} className={view === "kartu" ? "on" : ""} onClick={() => setView("kartu")}>
            Kartu Stok / Mutasi
          </button>
        </div>

        {view === "daftar" && (
          <>
            <div className="stk-toolbar">
              {warehouses.length > 1 && (
                <select value={whId} onChange={(e) => setWhId(e.target.value)} aria-label="Filter gudang">
                  <option value="">Semua Gudang</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                      {w.isDefault ? " (Default)" : ""}
                    </option>
                  ))}
                </select>
              )}
              <input
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setShown(100);
                }}
                placeholder="Filter SKU atau nama produk…"
                aria-label="Filter produk"
              />
              <button type="button" onClick={() => setReloadKey((k) => k + 1)} disabled={loading}>
                {loading ? "Memuat…" : "Muat ulang"}
              </button>
            </div>

            <div className="stk-chips" role="group" aria-label="Filter status stok">
              <button type="button" className={status === "all" ? "on" : ""} onClick={() => setStatus("all")}>
                Semua <b>{counts.all}</b>
              </button>
              {!perWh && (
                <button type="button" className={status === "low" ? "on" : ""} onClick={() => setStatus("low")}>
                  Menipis <b>{counts.low}</b>
                </button>
              )}
              <button type="button" className={status === "out" ? "on" : ""} onClick={() => setStatus("out")}>
                Habis <b>{counts.out}</b>
              </button>
            </div>

            <div className="stk-list">
              <div className="stk-row stk-row-head" aria-hidden="true">
                <span>Produk</span>
                <span>Stok</span>
                <span>Status</span>
                <span />
              </div>
              {filtered.slice(0, shown).map((row) => {
                const st = statusOf(row, perWh);
                const qn = Number(row.qtyBase);
                const min = Number(row.minStock);
                const big = bigText(row);
                const pct = min > 0 ? Math.max(0, Math.min(100, (qn / min) * 100)) : 0;
                return (
                  <div className="stk-row" key={row.productId}>
                    <button type="button" className="stk-name" onClick={() => void openCard(row)} title="Lihat kartu stok produk ini">
                      <b>{row.name}</b>
                      <small>{row.sku}</small>
                    </button>
                    <div className="stk-qty">
                      <b>
                        {fmt(qn)} {row.unit}
                      </b>
                      {big && <small>{big}</small>}
                    </div>
                    <div className="stk-state">
                      <span className={`stk-badge is-${st}`}>{STATUS_LABEL[st]}</span>
                      {!perWh && min > 0 && (
                        <>
                          <small>min. {fmt(min)}</small>
                          <div className={`dash-bar${st === "out" ? " is-out" : ""}`} aria-hidden="true">
                            <i style={{ width: `${st === "out" ? 100 : pct}%` }} />
                          </div>
                        </>
                      )}
                    </div>
                    <div className="stk-acts">
                      <button type="button" onClick={() => void openModal("adjust", row)}>
                        Koreksi
                      </button>
                      <button type="button" onClick={() => void openModal("transfer", row)}>
                        Transfer
                      </button>
                    </div>
                  </div>
                );
              })}
              {!loading && filtered.length === 0 && (
                <p className="stk-empty">{rows.length === 0 ? "Belum ada produk yang memakai stok." : "Tidak ada produk yang cocok dengan filter."}</p>
              )}
            </div>
            {filtered.length > shown && (
              <button type="button" onClick={() => setShown((n) => n + 100)}>
                Tampilkan lebih banyak ({filtered.length - shown} lagi)
              </button>
            )}
          </>
        )}

        {view === "kartu" && (
          <>
            <div className="stk-toolbar">
              <div className="stk-grow">
                <ProductPicker
                  value={movProduct}
                  onPick={(p) => {
                    setMovProduct(p);
                    setMovLimit(80);
                  }}
                />
              </div>
              {warehouses.length > 1 && (
                <select
                  value={movWh}
                  onChange={(e) => {
                    setMovWh(e.target.value);
                    setMovLimit(80);
                  }}
                  aria-label="Filter gudang"
                >
                  <option value="">Semua Gudang</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
              )}
              <select
                value={movType}
                onChange={(e) => {
                  setMovType(e.target.value);
                  setMovLimit(80);
                }}
                aria-label="Filter jenis mutasi"
              >
                <option value="">Semua Jenis</option>
                {Object.entries(MOVEMENT_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => setReloadKey((k) => k + 1)} disabled={movLoading}>
                {movLoading ? "Memuat…" : "Muat ulang"}
              </button>
            </div>

            <div className="stk-list">
              <div className="stk-mv stk-row-head" aria-hidden="true">
                <span>Waktu</span>
                <span>Keterangan</span>
                <span>Perubahan</span>
              </div>
              {movements.map((m) => {
                const n = Number(m.qtyBase);
                return (
                  <div className="stk-mv" key={m.id}>
                    <span className="muted">{new Date(m.occurredAt).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" })}</span>
                    <div className="stk-mv-info">
                      <b>{MOVEMENT_LABELS[m.movementType] ?? m.movementType}</b>
                      <small>
                        {!movProduct && (
                          <>
                            {m.productName} ·{" "}
                          </>
                        )}
                        {m.warehouseCode} · {m.note || (m.refType ? (REF_LABELS[m.refType] ?? m.refType) : "—")}
                      </small>
                    </div>
                    <b className={n > 0 ? "stk-pos" : "stk-neg"}>
                      {n > 0 ? "+" : "−"}
                      {fmt(Math.abs(n))} {m.baseUnit}
                    </b>
                  </div>
                );
              })}
              {!movLoading && movements.length === 0 && <p className="stk-empty">Belum ada data mutasi untuk filter ini.</p>}
            </div>
            {movements.length >= movLimit && movLimit < 300 && (
              <button type="button" onClick={() => setMovLimit((n) => Math.min(300, n + 80))}>
                Muat lebih banyak
              </button>
            )}
          </>
        )}
      </section>

      {modal?.kind === "adjust" && (
        <AdjustModal
          product={modal.product}
          warehouses={activeWh}
          defaultWhId={(whId && activeWh.some((w) => w.id === whId) ? whId : defaultWh?.id) ?? ""}
          onClose={() => setModal(null)}
          onDone={done}
        />
      )}
      {modal?.kind === "transfer" && (
        <TransferModal
          product={modal.product}
          warehouses={activeWh}
          defaultFromId={(whId && activeWh.some((w) => w.id === whId) ? whId : defaultWh?.id) ?? ""}
          onClose={() => setModal(null)}
          onDone={done}
        />
      )}
    </div>
  );
}
