import { type FormEvent, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { notifyError, notifySuccess } from "./feedback";
import { ReasonDialog } from "./confirm-dialog";
import { clearSessionDraft, readSessionDraft, saveSessionDraft, sessionDraftKey } from "./session-draft";
import { rupiah, type Me, type Product, type ProductUnit, type PurchaseRow, type Supplier } from "./lib";

interface Warehouse { id: string; code: string; name: string; isDefault: boolean; isActive: boolean }

interface Line {
  unit: ProductUnit;
  name: string;
  qty: string;
  cost: string;
}

interface PurchaseDraft {
  warehouseId: string; supplierId: string; newSupplier: string; dueDate: string; note: string;
  payAmount: string; method: string; cart: Line[]; productId: string; unitId: string; qty: string; cost: string;
  purchaseId: string | null;
}

/** Catat pembelian (barang sudah diterima) + bayar hutang. */
export function Pembelian({ me }: { me: Me }) {
  const draftKey = sessionDraftKey(me.id, "purchase");
  const [draft] = useState(() => readSessionDraft<PurchaseDraft>(draftKey, {
    warehouseId: "", supplierId: "", newSupplier: "", dueDate: "", note: "", payAmount: "", method: "cash",
    cart: [], productId: "", unitId: "", qty: "1", cost: "", purchaseId: null,
  }));
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState(draft.warehouseId);
  const [rows, setRows] = useState<PurchaseRow[]>([]);
  const [supplierId, setSupplierId] = useState(draft.supplierId);
  const [newSupplier, setNewSupplier] = useState(draft.newSupplier);
  const [dueDate, setDueDate] = useState(draft.dueDate);
  const [note, setNote] = useState(draft.note);
  const [payAmount, setPayAmount] = useState(draft.payAmount);
  const [method, setMethod] = useState(draft.method);
  const [cart, setCart] = useState<Line[]>(draft.cart);
  const [productId, setProductId] = useState(draft.productId);
  const [unitId, setUnitId] = useState(draft.unitId);
  const [qty, setQty] = useState(draft.qty);
  const [cost, setCost] = useState(draft.cost);
  const [error, setError] = useState("");
  const [, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [voidTarget, setVoidTarget] = useState<PurchaseRow | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidBusy, setVoidBusy] = useState(false);
  const payIds = useRef<Record<string, string>>({});
  const purchaseId = useRef<string | null>(draft.purchaseId); // dipakai ulang kalau simpan gagal, jadi tidak dobel
  const clearDraftAfterSuccess = useRef(false);

  function persistDraft() {
    saveSessionDraft<PurchaseDraft>(draftKey, { warehouseId, supplierId, newSupplier, dueDate, note, payAmount, method, cart, productId, unitId, qty, cost, purchaseId: purchaseId.current });
  }

  useEffect(() => {
    if (clearDraftAfterSuccess.current) {
      clearDraftAfterSuccess.current = false;
      clearSessionDraft(draftKey);
      return;
    }
    const hasDraft = cart.length > 0 || !!supplierId || !!newSupplier.trim() || !!dueDate || !!note.trim() || !!payAmount || !!productId || !!unitId || !!cost;
    if (!hasDraft) clearSessionDraft(draftKey);
    else persistDraft();
  }, [draftKey, warehouseId, supplierId, newSupplier, dueDate, note, payAmount, method, cart, productId, unitId, qty, cost]);

  function load() {
    Promise.all([
      api<Product[]>("/products?limit=200"),
      api<Supplier[]>("/suppliers?limit=200"),
      api<PurchaseRow[]>("/purchases"),
      api<Warehouse[]>("/warehouses"),
    ])
      .then(([p, s, r, w]) => {
        setProducts(p);
        setSuppliers(s);
        setRows(r);
        const activeWh = w.filter((x) => x.isActive);
        setWarehouses(activeWh);
        const def = activeWh.find((x) => x.isDefault) ?? activeWh[0];
        if (def) setWarehouseId((prev) => prev || def.id);
      })
      .catch((err) => setError((err as Error).message));
  }
  useEffect(load, []);

  const product = products.find((p) => p.id === productId);
  const cartTotal = cart.reduce((n, l) => n + Number(l.qty) * Number(l.cost), 0);
  const paid = payAmount === "" ? 0 : Number(payAmount);

  function pickUnit(id: string) {
    setUnitId(id);
    const u = product?.units.find((x) => x.id === id);
    // harga pokok tersimpan per satuan dasar; harga per satuan beli = x konversi
    if (u && product?.costPrice) setCost(String(Number(product.costPrice) * Number(u.conversion)));
  }

  function addLine() {
    const u = product?.units.find((x) => x.id === unitId);
    if (!u || !product) return;
    setCart((c) => [...c, { unit: u, name: product.name, qty, cost }]);
    notifySuccess("Item pembelian ditambahkan", `${product.name} · ${qty} ${u.unit}`);
    setQty("1");
  }

  async function saveSupplier() {
    if (!newSupplier.trim()) return;
    setError("");
    try {
      const s = await api<{ id: string }>("/suppliers", { method: "POST", body: JSON.stringify({ name: newSupplier }) });
      setNewSupplier("");
      load();
      setSupplierId(s.id);
      notifySuccess("Supplier berhasil ditambahkan", newSupplier.trim());
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal menambahkan supplier", err);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      purchaseId.current ??= crypto.randomUUID();
      persistDraft();
      const res = await api<{ poNo: string; total: string; outstanding: string }>("/purchases", {
        method: "POST",
        body: JSON.stringify({
          id: purchaseId.current,
          supplierId,
          ...(warehouseId ? { warehouseId } : {}),
          ...(dueDate ? { dueDate } : {}),
          ...(note ? { note } : {}),
          items: cart.map((l) => ({ productUnitId: l.unit.id, qty: Number(l.qty), unitCost: Number(l.cost) })),
          ...(paid > 0 ? { payment: { amount: paid, method } } : {}),
        }),
      });
      purchaseId.current = null;
      clearDraftAfterSuccess.current = true;
      clearSessionDraft(draftKey);
      setInfo(`Tersimpan ${res.poNo} · total ${rupiah(res.total)} · sisa hutang ${rupiah(res.outstanding)}`);
      notifySuccess("Pembelian berhasil disimpan", `${res.poNo} · ${rupiah(res.total)}`);
      setCart([]);
      setNote("");
      setDueDate("");
      setPayAmount("");
      load();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal menyimpan pembelian", err);
    } finally {
      setBusy(false);
    }
  }

  async function voidPurchase(row: PurchaseRow) {
    const reason = voidReason.trim();
    if (!reason || !voidTarget) return;
    setError("");
    setInfo("");
    setVoidBusy(true);
    try {
      await api(`/purchases/${voidTarget.id}/void`, { method: "POST", body: JSON.stringify({ reason }) });
      setInfo(`${row.poNo} dibatalkan, stok dikembalikan.`);
      notifySuccess("Pembelian dibatalkan", `${row.poNo} · stok dikembalikan`);
      setVoidTarget(null);
      setVoidReason("");
      load();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal membatalkan pembelian", err);
    } finally {
      setVoidBusy(false);
    }
  }

  async function pay(row: PurchaseRow, amount: string, methodPay: string) {
    setError("");
    setInfo("");
    payIds.current[row.id] ??= crypto.randomUUID();
    try {
      await api(`/purchases/${row.id}/payments`, {
        method: "POST",
        body: JSON.stringify({ id: payIds.current[row.id], amount: Number(amount), method: methodPay }),
      });
      delete payIds.current[row.id];
      setInfo(`Bayar ${rupiah(amount)} untuk ${row.poNo} tersimpan.`);
      notifySuccess("Pembayaran hutang tersimpan", `${row.poNo} · ${rupiah(amount)}`);
      load();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Pembayaran hutang gagal", err);
    }
  }

  return (
    <main>
      <section className="left">
        <h3>Pembelian terakhir</h3>
        {error && <div className="error">{error}</div>}
        {voidTarget && <ReasonDialog title={`Batalkan ${voidTarget.poNo}?`} description="Stok pembelian akan dikembalikan dan pembatalan dicatat." value={voidReason} onChange={setVoidReason} onCancel={() => setVoidTarget(null)} onConfirm={() => void voidPurchase(voidTarget)} busy={voidBusy} />}
        {!rows.length && <p className="muted">Belum ada pembelian.</p>}
        {rows.map((r) => (
          <div className="piutang" key={r.id}>
            <div>
              <b>{r.supplier}</b> <small className="muted">{r.poNo}</small>
              <div className="muted">
                {r.orderDate} · total {rupiah(r.total)}
                {Number(r.outstanding) > 0 ? ` · sisa ${rupiah(r.outstanding)}` : " · lunas"}
                {r.dueDate && <> · tempo {r.dueDate}</>}
              </div>
              {(me.role === "owner" || me.role === "admin") && (
                <button className="link" onClick={() => { setVoidReason(""); setVoidTarget(r); }}>
                  Batalkan
                </button>
              )}
            </div>
            {Number(r.outstanding) > 0 ? <PayInline outstanding={r.outstanding} onPay={pay} row={r} /> : <span className="muted">—</span>}
          </div>
        ))}
      </section>

      <section className="right">
        <h3>Catat pembelian</h3>
        <form className="form" onSubmit={submit}>
          <label>
            Gudang Penerima
            <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} required>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} — {w.name}{w.isDefault ? " (Default)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            Supplier
            <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required>
              <option value="">— pilih —</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <div className="payrow">
            <input value={newSupplier} onChange={(e) => setNewSupplier(e.target.value)} placeholder="atau supplier baru" />
            <button type="button" onClick={saveSupplier} disabled={!newSupplier.trim()}>
              Tambah
            </button>
          </div>

          <label>
            Barang
            <select
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                const p = products.find((x) => x.id === e.target.value);
                const u = p?.units.find((x) => x.unit === p.baseUnit) ?? p?.units[0];
                if (u) {
                  setUnitId(u.id);
                  if (p?.costPrice) setCost(String(Number(p.costPrice) * Number(u.conversion)));
                }
              }}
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
            <div className="payrow">
              <select value={unitId} onChange={(e) => pickUnit(e.target.value)}>
                {product.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.unit}
                  </option>
                ))}
              </select>
              <input type="number" min="0.0001" step="0.0001" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="qty" />
              <input type="number" min="0" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="harga/satuan" />
              <button type="button" onClick={addLine} disabled={!unitId || !Number(qty) || cost === ""}>
                Tambah
              </button>
            </div>
          )}

          {cart.map((l, i) => (
            <div className="poline" key={i}>
              <span>
                {l.name} <small className="muted">({l.unit.unit})</small>
              </span>
              <span className="num">
                {l.qty} × {rupiah(l.cost)}
              </span>
              <span className="num">{rupiah(Number(l.qty) * Number(l.cost))}</span>
              <button type="button" onClick={() => {
                setCart((c) => c.filter((_, j) => j !== i));
                notifySuccess(`${l.name} dihapus dari pembelian`);
              }}>
                ×
              </button>
            </div>
          ))}
          {cart.length > 0 && (
            <div className="rline">
              <b>Total</b>
              <b>{rupiah(cartTotal)}</b>
            </div>
          )}

          <div className="payrow">
            <input type="number" min="0" step="0.01" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} placeholder="bayar sekarang (boleh 0)" />
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="cash">Tunai</option>
              <option value="transfer">Transfer</option>
              <option value="qris">QRIS</option>
              <option value="other">Lain</option>
            </select>
          </div>
          {paid > 0 && paid < cartTotal && <p className="muted">Sisa {rupiah(cartTotal - paid)} jadi hutang.</p>}

          <label>
            Jatuh tempo (opsional)
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </label>
          <label>
            Catatan (opsional)
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button className="pay" disabled={busy || !supplierId || !cart.length || paid > cartTotal}>
            {busy ? "Menyimpan…" : "Simpan pembelian"}
          </button>
        </form>
      </section>
    </main>
  );
}

function PayInline({
  row,
  outstanding,
  onPay,
}: {
  row: PurchaseRow;
  outstanding: string;
  onPay: (row: PurchaseRow, amount: string, method: string) => Promise<void>;
}) {
  const [amount, setAmount] = useState(outstanding);
  const [method, setMethod] = useState("cash");
  const [busy, setBusy] = useState(false);
  useEffect(() => setAmount(outstanding), [outstanding]);

  return (
    <>
      <input type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <select value={method} onChange={(e) => setMethod(e.target.value)}>
        <option value="cash">Tunai</option>
        <option value="transfer">Transfer</option>
        <option value="qris">QRIS</option>
        <option value="other">Lain</option>
      </select>
      <button
        disabled={busy || !Number(amount)}
        onClick={async () => {
          setBusy(true);
          try {
            await onPay(row, amount, method);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "…" : "Bayar"}
      </button>
    </>
  );
}
