import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { cartTotal, lineTotal, pickPrice, toBaseQty } from "@multi-uom/shared";
import { api, hasToken, setTokens } from "./api";
import { rupiah, type Customer, type Me, type Product, type ProductUnit, type Tier } from "./lib";
import { Master, Piutang, Riwayat, Stok } from "./pages";
import { Pembelian } from "./purchases";
import { OwnerDashboard } from "./dashboard";

interface CartLine {
  productId: string;
  unit: ProductUnit;
  name: string;
  qty: string;
}
interface SaleResult {
  invoiceNo: string;
  total: string;
  change: string;
  outstanding: string;
  methodLabel: string;
  customerName?: string;
  printedAt: string;
  lines: { name: string; unit: string; qty: string; total: string }[];
}

function priceAt(unit: ProductUnit, qty: string, tier: string): string | null {
  try {
    return pickPrice(unit.prices, qty || "1", tier);
  } catch {
    return null;
  }
}

function lineAt(unit: ProductUnit, qty: string, tier: string): string | null {
  const price = priceAt(unit, qty, tier);
  if (!price) return null;
  try {
    return lineTotal({ qty, unitPrice: price });
  } catch {
    return null;
  }
}

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!hasToken()) {
      setReady(true);
      return;
    }
    api<Me>("/auth/me")
      .then(setMe)
      .catch(() => setTokens(null))
      .finally(() => setReady(true));
  }, []);

  if (!ready) return <div className="center">Memuat…</div>;
  if (!me) return <Login onLogin={setMe} />;
  return (
    <Shell
      me={me}
      onLogout={async () => {
        await api("/auth/logout", { method: "POST" }).catch(() => {});
        setTokens(null);
        setMe(null);
      }}
    />
  );
}

type Tab = "dashboard" | "kasir" | "riwayat" | "piutang" | "stok" | "pembelian" | "master";

function Shell({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const tabs: [Tab, string][] =
    me.role === "warehouse"
      ? [["stok", "Stok"]]
      : me.role === "cashier"
        ? [
            ["kasir", "Kasir"],
            ["riwayat", "Riwayat"],
            ["piutang", "Piutang"],
          ]
        : me.role === "owner"
          ? [
              ["dashboard", "Dashboard"],
              ["kasir", "Kasir"],
              ["riwayat", "Riwayat"],
              ["piutang", "Piutang"],
              ["pembelian", "Pembelian"],
              ["stok", "Stok"],
              ["master", "Master"],
            ]
          : [
              ["kasir", "Kasir"],
              ["riwayat", "Riwayat"],
              ["piutang", "Piutang"],
              ["pembelian", "Pembelian"],
              ["stok", "Stok"],
              ["master", "Master"],
            ];
  const [tab, setTab] = useState<Tab>(tabs[0]![0]);
  const [menuOpen, setMenuOpen] = useState(false);
  const kasirVisited = useRef(false);
  if (tab === "kasir") kasirVisited.current = true;

  return (
    <div className="app">
      <header>
        <div className="header-brand">
          <button
            type="button"
            className="menu-toggle"
            aria-label="Buka menu navigasi"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
          >
            {menuOpen ? "✕" : "☰"}
          </button>
          <strong>{tabs.find(([id]) => id === tab)?.[1] ?? "Kasir"}</strong>
        </div>
        <nav className={menuOpen ? "nav-pills open" : "nav-pills"} aria-label="Navigasi utama">
          {tabs.map(([id, label]) => (
            <button
              type="button"
              key={id}
              className={tab === id ? "pill on" : "pill"}
              onClick={() => {
                setTab(id);
                setMenuOpen(false);
              }}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="header-meta">
          <span>
            {me.name} · {me.role}
          </span>
          <button type="button" onClick={onLogout}>Keluar</button>
        </div>
      </header>
      {tab === "dashboard" && <OwnerDashboard />}
      {kasirVisited.current && (
        <div hidden={tab !== "kasir"}>
          <Kasir active={tab === "kasir"} />
        </div>
      )}
      {tab === "riwayat" && <Riwayat me={me} />}
      {tab === "piutang" && <Piutang />}
      {tab === "pembelian" && <Pembelian me={me} />}
      {tab === "stok" && <Stok me={me} />}
      {tab === "master" && <Master me={me} />}
    </div>
  );
}

function Login({ onLogin }: { onLogin: (me: Me) => void }) {
  const [slug, setSlug] = useState("demo");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setTokens(null);
      const tokens = await api<{ accessToken: string; refreshToken: string }>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ slug, email, password }),
      });
      setTokens(tokens);
      onLogin(await api<Me>("/auth/me"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="login" onSubmit={submit}>
      <h1>Kasir</h1>
      <label>
        Toko (slug)
        <input value={slug} onChange={(e) => setSlug(e.target.value)} required />
      </label>
      <label>
        Email
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </label>
      <label>
        Password
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </label>
      {error && <p className="error">{error}</p>}
      <button disabled={busy}>{busy ? "Masuk…" : "Masuk"}</button>
    </form>
  );
}

function Kasir({ active }: { active: boolean }) {
  const [q, setQ] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<{ id: string; code: string; name: string; isDefault: boolean; isActive: boolean }[]>([]);
  const [saleWarehouseId, setSaleWarehouseId] = useState("");
  const [stockByProduct, setStockByProduct] = useState<Record<string, number>>({});
  const [salesCountByProduct, setSalesCountByProduct] = useState<Record<string, number>>({});
  const [undoCart, setUndoCart] = useState<CartLine[] | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [customerQ, setCustomerQ] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState("");
  const [payment, setPayment] = useState("");
  const [paymentTouched, setPaymentTouched] = useState(false);
  const [method, setMethod] = useState("cash");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SaleResult | null>(null);
  const saleId = useRef<string | null>(null);
  const errRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (error) errRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [error]);

  useEffect(() => {
    api<Tier[]>("/price-tiers").then(setTiers).catch(() => {});
    api<{ id: string; code: string; name: string; isDefault: boolean; isActive: boolean }[]>("/warehouses")
      .then((ws) => {
        const active = ws.filter((w) => w.isActive);
        setWarehouses(active);
        const def = active.find((w) => w.isDefault) ?? active[0];
        if (def) setSaleWarehouseId((prev) => prev || def.id);
      })
      .catch(() => {});
    api<{ id: string; status?: string }[]>("/sales?limit=100")
      .then(async (sales) => {
        const validSales = sales.filter((s) => s.status !== "void").slice(0, 40);
        const details = await Promise.all(
          validSales.map((s) =>
            api<{ items?: { productId?: string; qty?: string | number }[] }>(`/sales/${s.id}`).catch(() => null),
          ),
        );
        const freq: Record<string, number> = {};
        for (const d of details) {
          for (const it of d?.items ?? []) {
            if (!it.productId) continue;
            freq[it.productId] = (freq[it.productId] ?? 0) + (Number(it.qty) || 1);
          }
        }
        setSalesCountByProduct(freq);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F2" && active) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const stockUrl = saleWarehouseId ? `/stock?warehouseId=${encodeURIComponent(saleWarehouseId)}` : "/stock";
    api<{ productId: string; qtyBase: string | number }[]>(stockUrl)
      .then((rows) => {
        const map: Record<string, number> = {};
        for (const r of rows) map[r.productId] = Number(r.qtyBase ?? 0);
        setStockByProduct(map);
      })
      .catch(() => {});
  }, [saleWarehouseId, active]);

  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => {
      api<Product[]>(`/products?limit=50&q=${encodeURIComponent(q)}`)
        .then(setProducts)
        .catch((err) => setError((err as Error).message));
    }, 200);
    return () => clearTimeout(t);
  }, [q, active]);

  useEffect(() => {
    if (!customerQ.trim()) {
      setCustomers([]);
      return;
    }
    const t = setTimeout(() => {
      api<Customer[]>(`/customers?q=${encodeURIComponent(customerQ)}`).then(setCustomers).catch(() => {});
    }, 200);
    return () => clearTimeout(t);
  }, [customerQ]);

  const tier = customer?.tier ?? tiers.find((t) => t.isDefault)?.code ?? tiers[0]?.code ?? "";

  const totals = useMemo(() => {
    if (!cart.length) return null;
    try {
      const lines = cart.map((l) => {
        const unitPrice = priceAt(l.unit, l.qty, tier);
        if (!unitPrice) throw new Error("harga belum di-set");
        return { qty: l.qty, unitPrice };
      });
      return cartTotal(lines, discount || "0");
    } catch {
      return null;
    }
  }, [cart, discount, tier]);

  useEffect(() => {
    if (!paymentTouched) setPayment(totals?.total ?? "");
  }, [totals, paymentTouched]);

  function add(p: Product, unit: ProductUnit) {
    setResult(null);
    setUndoCart(null);
    setCart((c) => {
      const i = c.findIndex((l) => l.unit.id === unit.id);
      if (i < 0) return [...c, { productId: p.id, unit, name: p.name, qty: "1" }];
      const next = [...c];
      next[i] = { ...next[i]!, qty: String(Number(next[i]!.qty) + 1) };
      return next;
    });
  }

  function setQty(i: number, qty: string) {
    setCart((c) => c.map((l, j) => (j === i ? { ...l, qty } : l)));
  }

  function remove(i: number) {
    setCart((c) => c.filter((_, j) => j !== i));
  }

  /** Enter di kolom cari / scan barcode: cari ke server (daftar di layar bisa masih basi). */
  async function addByCode(raw: string) {
    const term = raw.trim().toLowerCase();
    if (!term) return;
    setError("");
    try {
      const found = await api<Product[]>(`/products?limit=50&q=${encodeURIComponent(raw.trim())}`);
      let hit: { p: Product; u: ProductUnit } | undefined;
      // 1) barcode persis: pakai satuan yang barcode-nya dipindai
      for (const p of found) {
        const u = p.units.find((x) => (x.barcode ?? "").toLowerCase() === term);
        if (u) {
          hit = { p, u };
          break;
        }
      }
      // 2) SKU persis, atau hasil tunggal: pakai satuan default jual
      if (!hit) {
        const p = found.find((x) => x.sku.toLowerCase() === term) ?? (found.length === 1 ? found[0] : undefined);
        const u = p && (p.units.find((x) => x.isDefaultSale && priceAt(x, "1", tier)) ?? p.units.find((x) => priceAt(x, "1", tier)));
        if (p && u) hit = { p, u };
      }
      if (!hit) {
        setError(found.length ? "Ada beberapa produk yang cocok, pilih dari daftar." : `Produk atau barcode "${raw.trim()}" tidak ditemukan.`);
        return;
      }
      if (!priceAt(hit.u, "1", tier)) {
        setError(`Harga ${hit.p.name} (${hit.u.unit}) belum di-set.`);
        return;
      }
      add(hit.p, hit.u);
      setQ("");
      searchRef.current?.focus();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function checkout() {
    if (!totals || !cart.length) return;
    setBusy(true);
    setError("");
    setResult(null);
    const paid = payment === "" ? Number(totals.total) : Number(payment);
    try {
      saleId.current ??= crypto.randomUUID(); // dipakai ulang kalau retry, jadi tidak dobel
      const res = await api<{ invoiceNo: string; total: string; change: string; outstanding: string }>("/sales", {
        method: "POST",
        body: JSON.stringify({
          id: saleId.current,
          ...(saleWarehouseId ? { warehouseId: saleWarehouseId } : {}),
          customerId: customer?.id,
          discount: Number(discount || 0),
          items: cart.map((l) => ({ productUnitId: l.unit.id, qty: Number(l.qty), discount: 0 })),
          ...(paid > 0 ? { payment: { amount: paid, method } } : {}),
        }),
      });
      const methodLabel = method === "cash" ? "Tunai" : method === "transfer" ? "Transfer" : method === "qris" ? "QRIS" : "Lain";
      setResult({
        ...res,
        methodLabel,
        customerName: customer?.name,
        printedAt: new Date().toLocaleString("id-ID"),
        lines: cart.map((l) => ({
          name: l.name,
          unit: l.unit.unit,
          qty: l.qty,
          total: lineAt(l.unit, l.qty, tier) ?? "0.00",
        })),
      });
      setCart([]);
      setUndoCart(null);
      setQ("");
      setDiscount("");
      setPayment("");
      setPaymentTouched(false);
      setCustomer(null);
      setCustomerQ("");
      saleId.current = null;
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const [copiedReceipt, setCopiedReceipt] = useState(false);
  const [showAllProducts, setShowAllProducts] = useState(false);
  const [expandedProductId, setExpandedProductId] = useState<string | null>(null);
  const grand = Number(totals?.total ?? 0);
  const paid = payment === "" ? grand : Number(payment);
  const nonCashOver = method !== "cash" && paid > grand;

  return (
    <>
      <main>
        <section className="left">
          <div className="searchbar">
            <input
              ref={searchRef}
              autoFocus
              placeholder="Cari produk (nama, SKU, atau barcode · F2)"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void addByCode(q);
                }
              }}
            />
            {q && (
              <button type="button" className="clear-btn" onClick={() => setQ("")} aria-label="Bersihkan pencarian" title="Bersihkan">
                ×
              </button>
            )}
          </div>
          {!q.trim() && products.length > 10 && (
            <div className="catalog-meta">
              <span>
                Menampilkan {showAllProducts ? products.length : 10} dari {products.length} produk (terlaris)
              </span>
              <button type="button" className="link-btn" onClick={() => setShowAllProducts((v) => !v)}>
                {showAllProducts ? "Top 10 terlaris" : `Tampilkan semua (${products.length})`}
              </button>
            </div>
          )}
          <div className="products">
            {(() => {
              const ranked = [...products].sort((a, b) => {
                const diff = (salesCountByProduct[b.id] ?? 0) - (salesCountByProduct[a.id] ?? 0);
                return diff !== 0 ? diff : 0;
              });
              return (q.trim() || showAllProducts ? ranked : ranked.slice(0, 10));
            })().map((p) => {
              const open = expandedProductId === p.id;
              return (
                <div className={open ? "product open" : "product"} key={p.id}>
                  <div
                    className="pname clickable"
                    role="button"
                    tabIndex={0}
                    aria-expanded={open}
                    onClick={() => setExpandedProductId((cur) => (cur === p.id ? null : p.id))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setExpandedProductId((cur) => (cur === p.id ? null : p.id));
                      }
                    }}
                  >
                    <b>{p.name}</b>
                    <small>
                      {p.sku} · dasar {p.baseUnit} · stok {stockByProduct[p.id] ?? 0} {p.baseUnit} · {open ? "tutup" : `${p.units.length} satuan`}
                    </small>
                  </div>
                  {open && (
                    <div className="units">
                      {p.units.map((u) => {
                        const price = priceAt(u, "1", tier);
                        return (
                          <button
                            key={u.id}
                            disabled={!price}
                            onClick={(e) => {
                              e.stopPropagation();
                              add(p, u);
                            }}
                          >
                            + {u.unit} <span>{price ? rupiah(price) : "harga belum di-set"}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {!products.length && <p className="muted">Produk tidak ditemukan.</p>}
          </div>
        </section>

        <section className="right">
          <div className="cart-head">
            <h3>
              Keranjang{cart.length > 0 ? <span className="cart-count">{cart.length} item</span> : null}
            </h3>
            {cart.length > 0 && (
              <button
                type="button"
                className="clear-cart-btn"
                onClick={() => {
                  if (cart.length > 1) setUndoCart(cart);
                  setCart([]);
                  setPayment("");
                  setPaymentTouched(false);
                  saleId.current = null;
                }}
              >
                Kosongkan
              </button>
            )}
          </div>
          {!cart.length && (
            <div className="empty-cart-row">
              <p className="muted">Belum ada item.</p>
              {undoCart && undoCart.length > 0 && (
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setCart(undoCart);
                    setUndoCart(null);
                  }}
                >
                  Batalkan kosongkan ({undoCart.length})
                </button>
              )}
            </div>
          )}
          {cart.length > 0 && (
            <div className="cart-items">
              {cart.map((l, i) => (
                <div className="cartline" key={l.unit.id}>
                  <div>
                    {l.name} <small>({l.unit.unit})</small>
                    {(() => {
                      const avail = stockByProduct[l.productId];
                      let needed = 0;
                      try {
                        needed = Number(toBaseQty(Number(l.qty) || 0, l.unit.conversion));
                      } catch {
                        needed = 0;
                      }
                      const overStock = typeof avail === "number" && needed > avail;
                      const nextTier = l.unit.prices
                        .filter((pr) => pr.tier === tier && Number(pr.minQty) > (Number(l.qty) || 1))
                        .sort((a, b) => Number(a.minQty) - Number(b.minQty))[0];
                      return (
                        <>
                          {overStock && <div className="line-warn">Melebihi stok ({avail})</div>}
                          {nextTier && (
                            <div className="line-hint">
                              Min. {nextTier.minQty} {l.unit.unit}: {rupiah(nextTier.price)}
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                  <div className="qty-ctl">
                    <button
                      type="button"
                      aria-label="Kurangi jumlah"
                      disabled={(Number(l.qty) || 0) <= 1}
                      onClick={() => {
                        const cur = Number(l.qty) || 1;
                        const next = Math.max(1, +(cur - 1).toFixed(4));
                        setQty(i, String(next));
                      }}
                    >
                      −
                    </button>
                    <input type="number" min="0.0001" step="0.0001" value={l.qty} onChange={(e) => setQty(i, e.target.value)} />
                    <button
                      type="button"
                      aria-label="Tambah jumlah"
                      onClick={() => {
                        const cur = Number(l.qty) || 0;
                        const next = +(cur + 1).toFixed(4);
                        setQty(i, String(next));
                      }}
                    >
                      +
                    </button>
                  </div>
                  <span>{lineAt(l.unit, l.qty, tier) ? rupiah(lineAt(l.unit, l.qty, tier)!) : "—"}</span>
                  <button type="button" onClick={() => remove(i)} title="hapus">
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          {warehouses.length > 0 && (
            <div className="field">
              <label>Gudang / Lokasi Stok</label>
              <select value={saleWarehouseId} onChange={(e) => setSaleWarehouseId(e.target.value)}>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {w.name}{w.isDefault ? " (Default)" : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="field">
            <label>Pelanggan (opsional, untuk tempo)</label>
            {customer ? (
              <div className="chip">
                {customer.name} · {customer.tier ?? "ecer"}
                <button
                  onClick={() => {
                    setCustomer(null);
                    setCustomerQ("");
                  }}
                >
                  ×
                </button>
              </div>
            ) : (
              <>
                <input value={customerQ} onChange={(e) => setCustomerQ(e.target.value)} placeholder="Cari nama pelanggan" />
                {customers.length > 0 && (
                  <div className="dropdown">
                    {customers.map((c) => (
                      <button
                        key={c.id}
                        onClick={() => {
                          setCustomer(c);
                          setCustomers([]);
                          setCustomerQ("");
                        }}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="field">
            <label>Diskon total (Rp)</label>
            <input type="number" min="0" value={discount} onChange={(e) => setDiscount(e.target.value)} />
          </div>

          <div className="totals">
            <div>
              <span>Subtotal</span>
              <span>{totals ? rupiah(totals.subtotal) : "—"}</span>
            </div>
            <div>
              <span>Diskon</span>
              <span>{totals ? rupiah(totals.discount) : "—"}</span>
            </div>
            <div className="grand">
              <b>Total</b>
              <b>{totals ? rupiah(totals.total) : "—"}</b>
            </div>
          </div>

          <div className="field">
            <label>Bayar</label>
            <div className="payrow">
              <input
                type="number"
                min="0"
                value={payment}
                onChange={(e) => {
                  setPaymentTouched(true);
                  setPayment(e.target.value);
                }}
              />
              <button
                type="button"
                onClick={() => {
                  setPayment(totals?.total ?? "");
                  setPaymentTouched(false);
                }}
              >
                Pas
              </button>
              <select value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="cash">Tunai</option>
                <option value="transfer">Transfer</option>
                <option value="qris">QRIS</option>
                <option value="other">Lain</option>
              </select>
            </div>
          </div>

          <div className="quickpay" role="group" aria-label="Nominal cepat">
            {[10000, 20000, 50000, 100000].map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() => {
                  setPaymentTouched(true);
                  setPayment(String(amt));
                }}
              >
                {amt / 1000}rb
              </button>
            ))}
          </div>

          {paid > grand && !nonCashOver && <p className="change-ok">Kembali {rupiah(paid - grand)}</p>}
          {nonCashOver && (
            <p className="credit-warn">
              Pembayaran non-tunai tidak boleh melebihi total ({rupiah(grand)}). Tekan "Pas" atau ganti metode ke Tunai.
            </p>
          )}
          {paid < grand &&
            (customer ? (
              <>
                <p className="change-due">Sisa jadi piutang {rupiah(grand - paid)}</p>
                {grand - paid > Number(customer.creditLimit || 0) && (
                  <p className="credit-warn">
                    Melebihi limit piutang {customer.name} ({rupiah(customer.creditLimit)}).
                  </p>
                )}
              </>
            ) : (
              <p className="change-due">Pilih pelanggan untuk jual tempo.</p>
            ))}

          {error && (
            <div className="error" role="alert" ref={errRef}>
              {error}
            </div>
          )}
          <button className="pay" disabled={!totals || !cart.length || busy || nonCashOver} onClick={checkout}>
            {busy ? "Menyimpan…" : "Bayar"}
          </button>

          {result && (
            <div className="receipt">
              <div className="receipt-head">
                <h3>Struk</h3>
                <div className="receipt-actions">
                  <button
                    type="button"
                    onClick={() => {
                      const lines = [
                        `Nota: ${result.invoiceNo}`,
                        `Waktu: ${result.printedAt}`,
                        ...(result.customerName ? [`Pelanggan: ${result.customerName}`] : []),
                        `Metode: ${result.methodLabel}`,
                        ...result.lines.map((l) => `${l.name} x ${l.qty} ${l.unit} = ${rupiah(l.total)}`),
                        `Total: ${rupiah(result.total)}`,
                      ];
                      if (Number(result.change) > 0) lines.push(`Kembali: ${rupiah(result.change)}`);
                      if (Number(result.outstanding) > 0) lines.push(`Piutang: ${rupiah(result.outstanding)}`);
                      navigator.clipboard?.writeText(lines.join("\n")).then(() => {
                        setCopiedReceipt(true);
                        setTimeout(() => setCopiedReceipt(false), 1800);
                      });
                    }}
                  >
                    {copiedReceipt ? "Tersalin" : "Salin Struk"}
                  </button>
                  <button type="button" onClick={() => window.print()}>
                    Cetak
                  </button>
                </div>
              </div>
              <p className="muted">
                {result.invoiceNo} · {result.methodLabel}
                {result.customerName ? ` · ${result.customerName}` : ""}
              </p>
              {result.lines.map((l, i) => (
                <div className="rline" key={i}>
                  <span>
                    {l.name} × {l.qty} {l.unit}
                  </span>
                  <span>{rupiah(l.total)}</span>
                </div>
              ))}
              <div className="rline">
                <b>Total</b>
                <b>{rupiah(result.total)}</b>
              </div>
              {Number(result.change) > 0 && (
                <div className="rline">
                  <span>Kembali</span>
                  <span>{rupiah(result.change)}</span>
                </div>
              )}
              {Number(result.outstanding) > 0 && (
                <div className="rline">
                  <span>Piutang</span>
                  <span>{rupiah(result.outstanding)}</span>
                </div>
              )}
              <button onClick={() => window.print()}>Cetak</button>
            </div>
          )}
        </section>
      </main>
    </>
  );
}
