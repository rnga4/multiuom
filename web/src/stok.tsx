import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { downloadCsv } from "./csv";
import { notifyError, notifySuccess } from "./feedback";
import { clearSessionDraft, readSessionDraft, saveSessionDraft, sessionDraftKey } from "./session-draft";
import type { Me, Product, StockListResponse, StockLocation, StockRow } from "./lib";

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
const localDateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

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
  stock_opname: "Stok opname",
  sale: "Nota penjualan",
  purchase: "Pembelian supplier",
  stock_transfer: "Transfer stok",
};

type Status = "out" | "low" | "ok";
const STOCK_PAGE_SIZE = 100;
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
function useStockMap(whId: string, productId: string) {
  const [map, setMap] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    if (!whId || !productId) {
      setMap(null);
      return;
    }
    let live = true;
    setMap(null);
    const params = new URLSearchParams({ warehouseId: whId, productIds: productId });
    api<StockListResponse>(`/stock?${params.toString()}`)
      .then(({ items }) => {
        if (!live) return;
        const m: Record<string, number> = {};
        for (const r of items) m[r.productId] = Number(r.qtyBase);
        setMap(m);
      })
      .catch(() => {
        if (live) setMap({});
      });
    return () => {
      live = false;
    };
  }, [whId, productId]);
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

function LocationModal({
  product,
  warehouses,
  defaultWhId,
  locations,
  onClose,
  onSaved,
}: {
  product: StockRow;
  warehouses: Warehouse[];
  defaultWhId: string;
  locations: StockLocation[];
  onClose: () => void;
  onSaved: (location: StockLocation | null, warehouseId: string) => void;
}) {
  const [warehouseId, setWarehouseId] = useState(defaultWhId || warehouses[0]?.id || "");
  const [location, setLocation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const existing = locations.find((item) => item.productId === product.productId && item.warehouseId === warehouseId);

  useEffect(() => setLocation(existing?.location ?? ""), [warehouseId, existing?.location]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!warehouseId) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<StockLocation | { deleted: true }>(`/stock/locations/${encodeURIComponent(warehouseId)}/${encodeURIComponent(product.productId)}`, {
        method: "PUT",
        body: JSON.stringify({ location: location.trim() || null }),
      });
      const saved = "location" in result ? result : null;
      notifySuccess(saved ? "Lokasi barang diperbarui" : "Lokasi barang dihapus", `${product.sku} · ${warehouses.find((w) => w.id === warehouseId)?.code ?? "gudang"}`);
      onSaved(saved, warehouseId);
    } catch (err) {
      setError((err as Error).message);
      notifyError("Lokasi barang gagal disimpan", err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Lokasi penyimpanan barang" onClose={onClose}>
      <form className="stk-form" onSubmit={(event) => void submit(event)}>
        <div className="stk-location-product">
          <b>{product.name}</b>
          <small>{product.sku}</small>
        </div>
        {warehouses.length === 0 ? (
          <p className="muted">Belum ada gudang aktif untuk diatur.</p>
        ) : (
          <>
            <label className="stk-field">
              <span>Gudang</span>
              <select value={warehouseId} onChange={(event) => setWarehouseId(event.target.value)} required>
                {warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.code} — {warehouse.name}</option>)}
              </select>
            </label>
            <label className="stk-field">
              <span>Lokasi utama</span>
              <input value={location} onChange={(event) => setLocation(event.target.value)} maxLength={120} placeholder="Contoh: Rak A · Baris 2 · Slot 04" />
            </label>
            <small className="muted">Satu lokasi utama per barang di setiap gudang. Kosongkan kolom untuk menghapus lokasi.</small>
          </>
        )}
        {error && <div className="error" role="alert">{error}</div>}
        <div className="stk-modal-actions">
          <button type="button" onClick={onClose} disabled={busy}>Batal</button>
          {warehouses.length > 0 && <button className="pay" disabled={busy || (!location.trim() && !existing)}>{busy ? "Menyimpan…" : location.trim() ? "Simpan lokasi" : "Hapus lokasi"}</button>}
        </div>
      </form>
    </Modal>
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

  async function pickOnEnter() {
    const term = q.trim();
    if (!term) return;
    try {
      const list = await api<Product[]>(`/products?limit=8&q=${encodeURIComponent(term)}`);
      const exact = list.find((p) => p.sku.toLowerCase() === term.toLowerCase() || p.units.some((u) => u.barcode === term));
      const hit = exact ?? (list.length === 1 ? list[0] : null);
      if (hit) {
        onPick(hit);
        setQ("");
      } else {
        setResults(list);
      }
    } catch {
      setResults([]);
    }
  }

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
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void pickOnEnter();
          }
        }}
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

type AdjustDraft = { product: Product | null; unitId: string; mode: StockAdjustMode; direction?: "in" | "out" | ""; qty: string; note: string; whId: string };

function AdjustModal({
  userId,
  product: initial,
  initialMode,
  warehouses,
  defaultWhId,
  onClose,
  onDone,
}: {
  userId: string;
  product: Product | null;
  initialMode?: StockAdjustMode;
  warehouses: Warehouse[];
  defaultWhId: string;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const draftKey = sessionDraftKey(userId, "stock-adjust");
  const [draft] = useState(() => readSessionDraft<AdjustDraft>(draftKey, { product: null, unitId: "", mode: "in", qty: "", note: "", whId: "" }));
  const [product, setProduct] = useState<Product | null>(initial ?? draft.product);
  const [unitId, setUnitId] = useState(draft.unitId || (initial ?? draft.product ? (baseUnitOf(initial ?? draft.product!)?.id ?? "") : ""));
  const [mode, setMode] = useState<AdjustDraft["mode"]>(initialMode ?? (draft.mode === "out" ? "correction" : draft.mode));
  const [direction, setDirection] = useState<"in" | "out" | "">(initialMode === "correction" ? "" : draft.mode === "out" ? "out" : draft.direction ?? "");
  const [qty, setQty] = useState(draft.qty);
  const [note, setNote] = useState(draft.note);
  const [whId, setWhId] = useState(draft.whId || defaultWhId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const stockMap = useStockMap(whId, product?.id ?? "");

  useEffect(() => {
    if (!whId && defaultWhId) setWhId(defaultWhId);
  }, [whId, defaultWhId]);

  useEffect(() => {
    if (!product && !qty && !note && mode === "in" && whId === defaultWhId) clearSessionDraft(draftKey);
    else saveSessionDraft<AdjustDraft>(draftKey, { product, unitId, mode, direction, qty, note, whId });
  }, [draftKey, product, unitId, mode, direction, qty, note, whId, defaultWhId]);

  const unit = product?.units.find((u) => u.id === unitId);
  const current = product && stockMap ? (stockMap[product.id] ?? 0) : null;
  const qtyNum = Number(qty) || 0;
  const isOut = mode === "out" || (mode === "correction" && direction === "out");
  const delta = (isOut ? -1 : 1) * qtyNum * Number(unit?.conversion ?? 1);
  const after = current === null ? null : current + delta;
  const negative = after !== null && after < 0;
  const wh = warehouses.find((w) => w.id === whId);

  const noteChips =
    mode === "in"
      ? ["Kiriman supplier", "Retur dari pelanggan"]
      : mode === "correction"
        ? direction === "out" ? ["Selisih hitung", "Barang rusak", "Barang hilang"] : direction === "in" ? ["Selisih hitung", "Barang ditemukan", "Retur pelanggan"] : []
        : mode === "out" ? ["Barang pecah", "Barang rusak", "Barang hilang"] : ["Stok awal"];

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
          qty: isOut ? -qtyNum : qtyNum,
          type: mode === "opening" ? "opening" : "adjustment",
          note: note.trim(),
          ...(whId ? { warehouseId: whId } : {}),
        }),
      });
      clearSessionDraft(draftKey);
      onDone(`Tersimpan. Stok ${product.name}${wh ? ` di ${wh.code}` : ""} sekarang ${fmt(Number(res.stockAfter))} ${product.baseUnit}.`);
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal menyimpan perubahan stok", err);
      setBusy(false);
    }
  }

  return (
    <Modal title={mode === "correction" ? "Koreksi stok" : mode === "opening" ? "Stok awal" : "Stok masuk"} onClose={onClose}>
      <form className="stk-form" onSubmit={submit}>
        <div className="stk-field">
          <span>Produk</span>
          <ProductPicker value={product} onPick={pick} autoFocus />
        </div>

        <div className="stk-seg" role="group" aria-label="Jenis perubahan">
          <button type="button" className={mode === "in" ? "on" : ""} onClick={() => { setMode("in"); setDirection(""); }}>
            Stok masuk
          </button>
          <button type="button" className={mode === "correction" || mode === "out" ? "on" : ""} onClick={() => { setMode("correction"); setDirection(""); }}>
            Koreksi
          </button>
          <button type="button" className={mode === "opening" ? "on" : ""} onClick={() => { setMode("opening"); setDirection(""); }}>
            Stok awal
          </button>
        </div>

        {mode === "correction" && (
          <div className="stk-seg stk-direction" role="group" aria-label="Arah koreksi stok">
            <button type="button" className={direction === "in" ? "on" : ""} onClick={() => setDirection("in")}>Tambah stok</button>
            <button type="button" className={direction === "out" ? "on" : ""} onClick={() => setDirection("out")}>Kurangi stok</button>
          </div>
        )}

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
        {noteChips.length > 0 && <div className="stk-notechips">
          {noteChips.map((c) => (
            <button type="button" key={c} onClick={() => setNote(c)}>
              {c}
            </button>
          ))}
        </div>}

        {product && current !== null && (
          <div className={negative ? "stk-preview is-bad" : "stk-preview"}>
            <span>
              Stok {wh?.code ?? "saat ini"}: <b>{fmt(current)}</b> {product.baseUnit}
            </span>
            {qtyNum > 0 && (mode !== "correction" || !!direction) && (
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
        <button className="pay" disabled={busy || !product || !unitId || qtyNum <= 0 || note.trim().length < 3 || negative || (mode === "correction" && !direction)}>
          {busy ? "Menyimpan…" : "Simpan"}
        </button>
      </form>
    </Modal>
  );
}

// ---------- modal: transfer antar-gudang ----------

type TransferDraft = { product: Product | null; unitId: string; fromId: string; toId: string; qty: string; note: string };

function TransferModal({
  userId,
  product: initial,
  warehouses,
  defaultFromId,
  onClose,
  onDone,
}: {
  userId: string;
  product: Product | null;
  warehouses: Warehouse[];
  defaultFromId: string;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const draftKey = sessionDraftKey(userId, "stock-transfer");
  const defaultToId = warehouses.find((w) => w.id !== defaultFromId)?.id ?? "";
  const [draft] = useState(() => readSessionDraft<TransferDraft>(draftKey, { product: null, unitId: "", fromId: "", toId: "", qty: "", note: "" }));
  const [product, setProduct] = useState<Product | null>(initial ?? draft.product);
  const [unitId, setUnitId] = useState(draft.unitId || (initial ?? draft.product ? (baseUnitOf(initial ?? draft.product!)?.id ?? "") : ""));
  const [fromId, setFromId] = useState(draft.fromId || defaultFromId);
  const [toId, setToId] = useState(draft.toId || defaultToId);
  const [qty, setQty] = useState(draft.qty);
  const [note, setNote] = useState(draft.note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fromMap = useStockMap(fromId, product?.id ?? "");

  useEffect(() => {
    if (!fromId && defaultFromId) setFromId(defaultFromId);
    if (!toId && defaultToId) setToId(defaultToId);
  }, [fromId, toId, defaultFromId, defaultToId]);

  useEffect(() => {
    if (!product && !qty && !note && fromId === defaultFromId && toId === defaultToId) clearSessionDraft(draftKey);
    else saveSessionDraft<TransferDraft>(draftKey, { product, unitId, fromId, toId, qty, note });
  }, [draftKey, product, unitId, fromId, toId, qty, note, defaultFromId, defaultToId]);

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
      clearSessionDraft(draftKey);
      onDone(
        `Transfer ${product.name} ${fmt(Number(res.qtyBase))} ${product.baseUnit} berhasil: ${from?.code} jadi ${fmt(Number(res.fromAfter))}, ${to?.code} jadi ${fmt(Number(res.toAfter))}.`,
      );
    } catch (err) {
      setError((err as Error).message);
      notifyError("Transfer stok gagal", err);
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

// ---------- stok opname ----------

type OpnameLine = { product: Product; unitId: string; qty: string; system: string };
type OpnameResult = {
  refId: string;
  warehouseCode: string;
  counted: number;
  changed: number;
  results: { productId: string; sku: string; name: string; unit: string; systemBase: string; countedBase: string; diffBase: string }[];
};

async function fetchSystemStock(whId: string, productIds: string[]): Promise<Record<string, string>> {
  const m: Record<string, string> = {};
  const uniqueIds = [...new Set(productIds)];
  for (let index = 0; index < uniqueIds.length; index += 200) {
    const params = new URLSearchParams({ warehouseId: whId, productIds: uniqueIds.slice(index, index + 200).join(",") });
    const { items } = await api<StockListResponse>(`/stock?${params.toString()}`);
    for (const row of items) m[row.productId] = row.qtyBase;
  }
  return m;
}

const EPS = 0.00005;

interface OpnameDraft { whId: string; lines: OpnameLine[]; note: string }

function OpnamePanel({ userId, warehouses, defaultWhId, onSaved }: { userId: string; warehouses: Warehouse[]; defaultWhId: string; onSaved: () => void }) {
  const draftKey = sessionDraftKey(userId, "stock-opname");
  const [draft] = useState(() => readSessionDraft<OpnameDraft>(draftKey, { whId: defaultWhId, lines: [], note: "" }));
  const [whId, setWhId] = useState(draft.whId || defaultWhId);
  const [lines, setLines] = useState<OpnameLine[]>(draft.lines);
  const [, setSys] = useState<Record<string, string> | null>(null);
  const [note, setNote] = useState(draft.note);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [hint, setHint] = useState("");
  const [result, setResult] = useState<OpnameResult | null>(null);
  const [focusId, setFocusId] = useState("");
  const selectedWarehouseId = useRef(whId);
  selectedWarehouseId.current = whId;

  useEffect(() => {
    if (lines.length === 0 && !note.trim()) clearSessionDraft(draftKey);
    else saveSessionDraft<OpnameDraft>(draftKey, { whId, lines, note });
  }, [draftKey, whId, lines, note]);

  useEffect(() => {
    if (!whId && defaultWhId) setWhId(defaultWhId);
  }, [whId, defaultWhId]);

  useEffect(() => {
    const productIds = lines.map((line) => line.product.id);
    if (!whId || productIds.length === 0) {
      setSys({});
      return;
    }
    let live = true;
    setSys(null);
    fetchSystemStock(whId, productIds)
      .then((m) => {
        if (live) {
          setSys(m);
          setLines((current) => current.map((line) => ({ ...line, system: m[line.product.id] ?? "0" })));
        }
      })
      .catch((err) => {
        if (live) setError((err as Error).message);
      });
    return () => {
      live = false;
    };
  }, [whId]);

  useEffect(() => setConfirming(false), [lines, note]);

  useEffect(() => {
    if (!focusId) return;
    document.querySelector<HTMLInputElement>(`[data-qty="${focusId}"]`)?.focus();
    setFocusId("");
  }, [focusId]);

  const rows = lines.map((l) => {
    const unit = l.product.units.find((u) => u.id === l.unitId);
    const conv = Number(unit?.conversion ?? 1);
    const filled = l.qty.trim() !== "";
    const n = Number(l.qty);
    const valid = filled && Number.isFinite(n) && n >= 0;
    const system = Number(l.system);
    const diff = valid ? n * conv - system : null;
    return { l, conv, filled, valid, system, diff, changed: diff !== null && Math.abs(diff) >= EPS };
  });
  const ready = rows.filter((r) => r.valid);
  const invalid = rows.filter((r) => r.filled && !r.valid).length;
  const changedCount = ready.filter((r) => r.changed).length;

  async function add(p: Product | null) {
    if (!p) return;
    setResult(null);
    setError("");
    if (lines.some((l) => l.product.id === p.id)) {
      setHint(`${p.name} sudah ada di daftar.`);
      setFocusId(p.id);
      return;
    }
    if (!whId) {
      setHint("Pilih gudang sebelum menambahkan barang.");
      return;
    }
    setHint("Memuat stok sistem barang…");
    try {
      const current = await fetchSystemStock(whId, [p.id]);
      if (selectedWarehouseId.current !== whId) {
        setHint("Gudang berubah. Pilih barang lagi untuk menambahkan ke opname.");
        return;
      }
      const system = current[p.id] ?? "0";
      setSys((previous) => ({ ...(previous ?? {}), ...current }));
      setHint("");
      setLines((existing) => [{ product: p, unitId: baseUnitOf(p)?.id ?? "", qty: "", system }, ...existing]);
      setFocusId(p.id);
      notifySuccess("Produk ditambahkan ke daftar opname", p.name);
    } catch (err) {
      setHint("");
      setError((err as Error).message);
      notifyError("Gagal memuat stok barang", err);
    }
  }

  const patch = (id: string, v: Partial<OpnameLine>) => setLines((ls) => ls.map((l) => (l.product.id === id ? { ...l, ...v } : l)));

  async function refresh(showToast = false) {
    if (!whId) return;
    try {
      const m = await fetchSystemStock(whId, lines.map((line) => line.product.id));
      setSys(m);
      setLines((ls) => ls.map((l) => ({ ...l, system: m[l.product.id] ?? "0" })));
      if (showToast) notifySuccess("Stok sistem diperbarui");
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal memuat ulang stok", err);
    }
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      const res = await api<OpnameResult>("/stock/opname", {
        method: "POST",
        body: JSON.stringify({
          warehouseId: whId,
          note: note.trim() || undefined,
          items: ready.map((r) => ({ productUnitId: r.l.unitId, qty: Number(r.l.qty), expectedBase: r.l.system })),
        }),
      });
      setResult(res);
      notifySuccess("Stok opname berhasil disimpan", `${res.warehouseCode} · ${res.counted} produk dihitung`);
      setLines((ls) => ls.filter((l) => !ready.some((r) => r.l.product.id === l.product.id)));
      setNote("");
      onSaved();
      void refresh();
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      notifyError("Stok opname gagal disimpan", err);
      if (/berubah sejak dihitung/.test(msg)) await refresh();
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  const wh = warehouses.find((w) => w.id === whId);

  if (warehouses.length === 0) return <p className="stk-empty">Belum ada gudang aktif.</p>;

  return (
    <div className="opn">
      <p className="muted opn-intro">
        Hitung fisik barang di gudang, masukkan jumlah yang kamu temukan. Sistem menghitung selisihnya dan menyesuaikan stok. Produk yang tidak ikut dihitung tidak berubah.
      </p>

      <div className="stk-toolbar">
        {warehouses.length > 1 && (
          <select value={whId} onChange={(e) => setWhId(e.target.value)} disabled={lines.length > 0} aria-label="Gudang yang dihitung" title={lines.length > 0 ? "Kosongkan daftar untuk ganti gudang" : undefined}>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} — {w.name}
              </option>
            ))}
          </select>
        )}
        <div className="stk-grow opn-picker">
          <ProductPicker value={null} onPick={add} autoFocus />
        </div>
        {lines.length > 0 && (
          <>
            <button type="button" onClick={() => void refresh(true)} title="Ambil ulang stok sistem terbaru">
              Segarkan stok
            </button>
            <button type="button" onClick={() => {
              setLines([]);
              notifySuccess("Daftar opname dikosongkan");
            }}>Kosongkan</button>
          </>
        )}
      </div>
      <small className="muted">Scan barcode atau ketik SKU lalu Enter, isi jumlah, Enter lagi untuk produk berikutnya.</small>

      {hint && <div className="stk-info">{hint}</div>}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}

      {result && (
        <div className="opn-result" role="status">
          <b>
            Opname {result.warehouseCode} tersimpan: {result.counted} produk dihitung, {result.changed} disesuaikan.
          </b>
          {result.results
            .filter((r) => Number(r.diffBase) !== 0)
            .map((r) => {
              const d = Number(r.diffBase);
              return (
                <div className="opn-res-row" key={r.productId}>
                  <span>
                    {r.name} <small className="muted">{r.sku}</small>
                  </span>
                  <span className="muted">
                    {fmt(Number(r.systemBase))} → {fmt(Number(r.countedBase))} {r.unit}
                  </span>
                  <b className={d > 0 ? "stk-pos" : "stk-neg"}>
                    {d > 0 ? "+" : "−"}
                    {fmt(Math.abs(d))} {r.unit}
                  </b>
                </div>
              );
            })}
          {result.counted - result.changed > 0 && <small className="muted">{result.counted - result.changed} produk lain sudah sesuai dengan sistem.</small>}
        </div>
      )}

      {lines.length > 0 && (
        <div className="stk-list">
          <div className="opn-row stk-row-head" aria-hidden="true">
            <span>Produk</span>
            <span>Stok sistem</span>
            <span>Hasil hitung</span>
            <span>Selisih</span>
            <span />
          </div>
          {rows.map(({ l, system, diff, changed, valid, filled }) => (
            <div className="opn-row" key={l.product.id}>
              <div className="stk-name opn-name">
                <b>{l.product.name}</b>
                <small>{l.product.sku}</small>
              </div>
              <div className="stk-qty">
                <small className="opn-label">Sistem</small>
                <b>
                  {fmt(system)} {l.product.baseUnit}
                </b>
              </div>
              <div className="opn-count">
                <input
                  data-qty={l.product.id}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={l.qty}
                  placeholder="0"
                  onChange={(e) => patch(l.product.id, { qty: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      document.querySelector<HTMLInputElement>(".opn-picker input")?.focus();
                    }
                  }}
                  aria-label={`Hasil hitung ${l.product.name}`}
                />
                <select value={l.unitId} onChange={(e) => patch(l.product.id, { unitId: e.target.value })} aria-label="Satuan">
                  {l.product.units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.unit}
                    </option>
                  ))}
                </select>
              </div>
              <div className="opn-diff">
                {!filled ? (
                  <small className="muted">belum diisi</small>
                ) : !valid ? (
                  <small className="stk-neg">jumlah tidak valid</small>
                ) : !changed ? (
                  <span className="stk-badge is-ok">Sesuai</span>
                ) : (
                  <b className={(diff ?? 0) > 0 ? "stk-pos" : "stk-neg"}>
                    {(diff ?? 0) > 0 ? "+" : "−"}
                    {fmt(Math.abs(diff ?? 0))} {l.product.baseUnit}
                  </b>
                )}
              </div>
              <button type="button" className="stk-x" onClick={() => {
                setLines((ls) => ls.filter((x) => x.product.id !== l.product.id));
                notifySuccess(`${l.product.name} dihapus dari daftar opname`);
              }} aria-label={`Hapus ${l.product.name} dari daftar`}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {lines.length > 0 && (
        <div className="opn-foot">
          <label className="stk-field">
            <span>Catatan opname (opsional)</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} placeholder="mis. opname akhir bulan, rak A" />
          </label>
          <div className="opn-summary">
            <span>
              Terisi <b>{ready.length}</b> dari {lines.length} produk
            </span>
            <span>
              Selisih <b>{changedCount}</b> produk
            </span>
            {invalid > 0 && <span className="stk-neg">{invalid} baris belum valid</span>}
          </div>
          {!confirming ? (
            <button type="button" className="pay" disabled={busy || ready.length === 0 || invalid > 0} onClick={() => setConfirming(true)}>
              Simpan hasil opname
            </button>
          ) : (
            <div className="opn-confirm">
              <p>
                Simpan opname {wh?.code}? <b>{changedCount}</b> produk akan disesuaikan, {ready.length - changedCount} sudah sesuai. Stok langsung berubah dan riwayatnya tidak bisa dihapus.
              </p>
              <div className="opn-confirm-btns">
                <button type="button" className="pay" disabled={busy} onClick={() => void save()}>
                  {busy ? "Menyimpan…" : "Ya, simpan"}
                </button>
                <button type="button" disabled={busy} onClick={() => setConfirming(false)}>
                  Batal
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {lines.length === 0 && !result && <p className="stk-empty">Belum ada produk yang dihitung. Cari atau scan produk di atas untuk mulai.</p>}
    </div>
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
  return <StokPage userId={me.id} />;
}

type StockAdjustMode = "in" | "out" | "opening" | "correction";
type ModalState = { kind: "adjust" | "transfer"; product: Product | null; adjustMode?: StockAdjustMode } | null;
interface StockPageDraft { whId: string; q: string; status: "all" | "low" | "out"; shown: number; view: "daftar" | "kartu" | "opname"; modal: ModalState }

function StokPage({ userId }: { userId: string }) {
  const draftKey = sessionDraftKey(userId, "stock-page");
  const [draft] = useState(() => readSessionDraft<StockPageDraft>(draftKey, { whId: "", q: "", status: "all", shown: 100, view: "daftar", modal: null }));
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [whId, setWhId] = useState(draft.whId);
  const [rows, setRows] = useState<StockRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [stockCounts, setStockCounts] = useState({ all: 0, low: 0, out: 0 });
  const [loading, setLoading] = useState(true);
  const [loadingMoreStock, setLoadingMoreStock] = useState(false);
  const [exportingStock, setExportingStock] = useState(false);
  const [q, setQ] = useState(draft.q);
  const [status, setStatus] = useState<"all" | "low" | "out">(draft.status);
  const [shown, setShown] = useState(draft.shown);
  const [view, setView] = useState<"daftar" | "kartu" | "opname">(draft.view);
  const [modal, setModal] = useState<ModalState>(draft.modal);
  const [locationTarget, setLocationTarget] = useState<StockRow | null>(null);
  const [, setInfo] = useState("");
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const stockRequestId = useRef(0);

  const [movements, setMovements] = useState<Movement[]>([]);
  const [movLoading, setMovLoading] = useState(false);
  const [movProduct, setMovProduct] = useState<Product | null>(null);
  const [movWh, setMovWh] = useState("");
  const [movType, setMovType] = useState("");
  const [movLimit, setMovLimit] = useState(80);
  const [exportingMovements, setExportingMovements] = useState(false);

  useEffect(() => {
    const isCustom = !!whId || !!q || status !== "all" || shown !== 100 || view !== "daftar" || modal !== null;
    if (!isCustom) clearSessionDraft(draftKey);
    else saveSessionDraft<StockPageDraft>(draftKey, { whId, q, status, shown, view, modal });
  }, [draftKey, whId, q, status, shown, view, modal]);

  const activeWh = useMemo(() => warehouses.filter((w) => w.isActive), [warehouses]);
  const defaultWh = activeWh.find((w) => w.isDefault) ?? activeWh[0];
  const perWh = whId !== "";

  async function fetchLocationsFor(productIds: string[]): Promise<StockLocation[]> {
    const ids = [...new Set(productIds)];
    if (ids.length === 0) return [];
    const params = new URLSearchParams({ productIds: ids.join(",") });
    return api<StockLocation[]>(`/stock/locations?${params.toString()}`);
  }

  function mergeLocations(previous: StockLocation[], incoming: StockLocation[]): StockLocation[] {
    const incomingKeys = new Set(incoming.map((location) => `${location.productId}:${location.warehouseId}`));
    return [...previous.filter((location) => !incomingKeys.has(`${location.productId}:${location.warehouseId}`)), ...incoming];
  }

  function stockParams(offset: number, limit = STOCK_PAGE_SIZE): URLSearchParams {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset), status });
    if (whId) params.set("warehouseId", whId);
    if (q.trim()) params.set("q", q.trim());
    return params;
  }

  useEffect(() => {
    api<Warehouse[]>("/warehouses")
      .then(setWarehouses)
      .catch((err) => setError((err as Error).message));
  }, []);

  useEffect(() => {
    let live = true;
    const requestId = ++stockRequestId.current;
    setLoading(true);
    setLoadingMoreStock(false);
    setRows([]);
    setTotalRows(0);
    setStockCounts({ all: 0, low: 0, out: 0 });
    setShown(0);
    setError("");
    const params = stockParams(0);
    const timer = setTimeout(() => {
      api<StockListResponse>(`/stock?${params.toString()}`)
      .then(async (result) => {
        if (!live || requestId !== stockRequestId.current) return;
        setRows(result.items);
        setTotalRows(result.total);
        setStockCounts(result.counts);
        setShown(result.items.length);
        const pageLocations = await fetchLocationsFor(result.items.map((row) => row.productId));
        if (live && requestId === stockRequestId.current) setLocations((previous) => mergeLocations(previous, pageLocations));
      })
      .catch((err) => {
        if (live && requestId === stockRequestId.current) setError((err as Error).message);
      })
      .finally(() => {
        if (live && requestId === stockRequestId.current) setLoading(false);
      });
    }, q.trim() ? 180 : 0);
    return () => {
      live = false;
      clearTimeout(timer);
      if (requestId === stockRequestId.current) stockRequestId.current++;
    };
  }, [whId, q, status, reloadKey]);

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

  const counts = stockCounts;

  function locationLabel(productId: string, source = locations): string {
    const productLocations = source.filter((location) => location.productId === productId);
    if (whId) return productLocations.find((location) => location.warehouseId === whId)?.location ?? "Lokasi belum diatur";
    if (!productLocations.length) return "Lokasi belum diatur";
    const first = productLocations[0]!;
    return `${first.warehouseCode} · ${first.location}${productLocations.length > 1 ? ` +${productLocations.length - 1} gudang` : ""}`;
  }

  const filtered = rows;

  async function loadMoreStock() {
    if (loadingMoreStock || loading || rows.length >= totalRows) return;
    const requestId = stockRequestId.current;
    setLoadingMoreStock(true);
    setError("");
    try {
      const result = await api<StockListResponse>(`/stock?${stockParams(rows.length).toString()}`);
      if (requestId !== stockRequestId.current) return;
      setRows((previous) => [...previous, ...result.items]);
      setTotalRows(result.total);
      setStockCounts(result.counts);
      setShown((previous) => previous + result.items.length);
      const pageLocations = await fetchLocationsFor(result.items.map((row) => row.productId));
      if (requestId === stockRequestId.current) setLocations((previous) => mergeLocations(previous, pageLocations));
    } catch (err) {
      if (requestId === stockRequestId.current) {
        setError((err as Error).message);
        notifyError("Gagal memuat stok berikutnya", err);
      }
    } finally {
      if (requestId === stockRequestId.current) setLoadingMoreStock(false);
    }
  }

  async function exportStockCsv() {
    const selectedWarehouse = warehouses.find((warehouse) => warehouse.id === whId);
    const warehouseLabel = selectedWarehouse ? `${selectedWarehouse.code} — ${selectedWarehouse.name}` : "Semua gudang";
    setExportingStock(true);
    setError("");
    try {
      const allRows: StockRow[] = [];
      let csvLocations = locations;
      let offset = 0;
      while (offset < totalRows) {
        const result = await api<StockListResponse>(`/stock?${stockParams(offset, 200).toString()}`);
        if (result.items.length === 0) break;
        allRows.push(...result.items);
        const pageLocations = await fetchLocationsFor(result.items.map((row) => row.productId));
        csvLocations = mergeLocations(csvLocations, pageLocations);
        offset += result.items.length;
      }
      const stamp = localDateKey(new Date());
      downloadCsv(`stok-${stamp}.csv`, ["SKU", "Nama Produk", "Gudang", "Lokasi", "Stok", "Satuan", "Stok Minimum", "Status"], allRows.map((row) => [
        row.sku,
        row.name,
        warehouseLabel,
        locationLabel(row.productId, csvLocations),
        row.qtyBase,
        row.unit,
        row.minStock,
        STATUS_LABEL[statusOf(row, perWh)],
      ]));
      notifySuccess("CSV stok berhasil diekspor", `${allRows.length} produk`);
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal mengekspor stok", err);
    } finally {
      setExportingStock(false);
    }
  }

  async function exportMovementsCsv() {
    setExportingMovements(true);
    setError("");
    try {
      const allMovements: Movement[] = [];
      let offset = 0;
      while (true) {
        const params = new URLSearchParams({ limit: "300", offset: String(offset) });
        if (movProduct) params.set("productId", movProduct.id);
        if (movWh) params.set("warehouseId", movWh);
        if (movType) params.set("type", movType);
        const batch = await api<Movement[]>(`/stock/movements?${params.toString()}`);
        allMovements.push(...batch);
        offset += batch.length;
        if (batch.length < 300) break;
      }
      const stamp = localDateKey(new Date());
      downloadCsv(`mutasi-stok-${stamp}.csv`, ["Waktu", "SKU", "Nama Produk", "Gudang", "Jenis Mutasi", "Perubahan", "Satuan", "Catatan", "Referensi", "ID Referensi"], allMovements.map((movement) => [
        new Date(movement.occurredAt).toLocaleString("id-ID"),
        movement.sku,
        movement.productName,
        `${movement.warehouseCode} — ${movement.warehouseName}`,
        MOVEMENT_LABELS[movement.movementType] ?? movement.movementType,
        movement.qtyBase,
        movement.baseUnit,
        movement.note,
        movement.refType ? (REF_LABELS[movement.refType] ?? movement.refType) : "",
        movement.refId,
      ]));
      notifySuccess("CSV mutasi berhasil diekspor", `${allMovements.length} baris`);
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal mengekspor mutasi stok", err);
    } finally {
      setExportingMovements(false);
    }
  }

  async function openModal(kind: "adjust" | "transfer", row?: StockRow, adjustMode?: StockAdjustMode) {
    setError("");
    let product: Product | null = null;
    if (row) {
      try {
        product = await fetchProduct(row);
      } catch (err) {
        setError((err as Error).message);
        notifyError("Gagal membuka aksi stok", err);
        return;
      }
      if (!product) {
        setError("Produk tidak ditemukan.");
        return;
      }
    }
    setModal({ kind, product, ...(adjustMode ? { adjustMode } : {}) });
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
      notifySuccess("Kartu stok dibuka", row.sku);
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal membuka kartu stok", err);
    }
  }

  function done(msg: string) {
    setModal(null);
    setInfo(msg);
    notifySuccess("Aksi stok berhasil", msg);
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
            <button type="button" className="pay" onClick={() => void openModal("adjust", undefined, "in")}>
              + Stok masuk
            </button>
            <button type="button" onClick={() => void openModal("adjust", undefined, "correction")}>
              Koreksi stok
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

        <div className="stk-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={view === "daftar"} className={view === "daftar" ? "on" : ""} onClick={() => setView("daftar")}>
            Daftar Stok
          </button>
          <button type="button" role="tab" aria-selected={view === "kartu"} className={view === "kartu" ? "on" : ""} onClick={() => setView("kartu")}>
            Riwayat stok
          </button>
          <button type="button" role="tab" aria-selected={view === "opname"} className={view === "opname" ? "on" : ""} onClick={() => setView("opname")}>
            Hitung stok
          </button>
        </div>

        {view === "opname" && (
          <OpnamePanel
            userId={userId}
            warehouses={activeWh}
            defaultWhId={(whId && activeWh.some((w) => w.id === whId) ? whId : defaultWh?.id) ?? ""}
            onSaved={() => setReloadKey((k) => k + 1)}
          />
        )}

        {view === "daftar" && (
          <>
            <div className="stk-toolbar">
              {warehouses.length > 1 && (
                <select value={whId} onChange={(e) => { setWhId(e.target.value); if (e.target.value) setStatus("all"); }} aria-label="Filter gudang">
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
                }}
                placeholder="Cari SKU, nama, atau lokasi…"
                aria-label="Filter produk"
              />
              <button type="button" onClick={() => setReloadKey((k) => k + 1)} disabled={loading}>
                {loading ? "Memuat…" : "Muat ulang"}
              </button>
              <button type="button" onClick={() => void exportStockCsv()} disabled={loading || exportingStock || totalRows === 0}>
                {exportingStock ? "Mengekspor…" : "Ekspor CSV"}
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

            <small className="muted">Menampilkan {filtered.length} dari {totalRows} produk</small>
            <div className="stk-list">
              <div className="stk-row stk-row-head" aria-hidden="true">
                <span>Produk</span>
                <span>Stok</span>
                <span>Status</span>
                <span />
              </div>
              {filtered.map((row) => {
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
                      <small className="stk-location-label" title={locationLabel(row.productId)}>⌖ {locationLabel(row.productId)}</small>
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
                      <button type="button" className="stk-row-primary" onClick={() => void openModal("adjust", row, "correction")} aria-label={`Koreksi stok ${row.name}`}>
                        Koreksi
                      </button>
                      <details className="stk-more">
                        <summary>Aksi lainnya</summary>
                        <div className="stk-more-menu">
                          <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); setLocationTarget(row); }}>Atur lokasi</button>
                          <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); void openModal("transfer", row); }}>Transfer</button>
                          <button type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); void openCard(row); }}>Riwayat barang</button>
                        </div>
                      </details>
                    </div>
                  </div>
                );
              })}
              {!loading && filtered.length === 0 && (
                <p className="stk-empty">{counts.all === 0 && !q.trim() && status === "all" && !perWh ? "Belum ada produk yang memakai stok." : "Tidak ada produk yang cocok dengan filter."}</p>
              )}
            </div>
            {filtered.length < totalRows && (
              <button type="button" onClick={() => void loadMoreStock()} disabled={loadingMoreStock}>
                {loadingMoreStock ? "Memuat…" : `Tampilkan lebih banyak (${totalRows - filtered.length} lagi)`}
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
              <button type="button" onClick={() => void exportMovementsCsv()} disabled={movLoading || exportingMovements || movements.length === 0}>
                {exportingMovements ? "Mengekspor…" : "Ekspor CSV"}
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
          userId={userId}
          product={modal.product}
          initialMode={modal.adjustMode}
          warehouses={activeWh}
          defaultWhId={(whId && activeWh.some((w) => w.id === whId) ? whId : defaultWh?.id) ?? ""}
          onClose={() => { clearSessionDraft(sessionDraftKey(userId, "stock-adjust")); setModal(null); }}
          onDone={done}
        />
      )}
      {modal?.kind === "transfer" && (
        <TransferModal
          userId={userId}
          product={modal.product}
          warehouses={activeWh}
          defaultFromId={(whId && activeWh.some((w) => w.id === whId) ? whId : defaultWh?.id) ?? ""}
          onClose={() => { clearSessionDraft(sessionDraftKey(userId, "stock-transfer")); setModal(null); }}
          onDone={done}
        />
      )}
      {locationTarget && (
        <LocationModal
          product={locationTarget}
          warehouses={activeWh}
          defaultWhId={(whId && activeWh.some((warehouse) => warehouse.id === whId) ? whId : defaultWh?.id) ?? ""}
          locations={locations}
          onClose={() => setLocationTarget(null)}
          onSaved={(saved, warehouseId) => {
            setLocations((previous) => [
              ...previous.filter((location) => location.productId !== locationTarget.productId || location.warehouseId !== warehouseId),
              ...(saved ? [saved] : []),
            ]);
            setLocationTarget(null);
            setReloadKey((key) => key + 1);
          }}
        />
      )}
    </div>
  );
}
