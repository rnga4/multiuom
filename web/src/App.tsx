import { lazy, Suspense, type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { cartTotal, lineTotal, pickPrice, toBaseQty } from "@multi-uom/shared";
import { api, hasToken, setTokens } from "./api";
import { getReceiptPaperWidth, printReceipt, saveReceiptPaperWidth, type ReceiptPaperWidth } from "./printing";
import { ReceiptPrintBrand, ReceiptPrintFooter } from "./receipt-print";
import { openReceiptTab, showReceiptTab, type SaleReceipt } from "./receipt-window";
import { readSessionDraft, saveSessionDraft, sessionDraftKey } from "./session-draft";
import { notifyError, notifySuccess, vibrateForAction } from "./feedback";
import { rupiah, type Customer, type Me, type Product, type ProductUnit, type StockListResponse, type Tier } from "./lib";

const Riwayat = lazy(() => import("./pages").then((module) => ({ default: module.Riwayat })));
const Piutang = lazy(() => import("./pages").then((module) => ({ default: module.Piutang })));
const Master = lazy(() => import("./pages").then((module) => ({ default: module.Master })));
const Stok = lazy(() => import("./stok").then((module) => ({ default: module.Stok })));
const Pembelian = lazy(() => import("./purchases").then((module) => ({ default: module.Pembelian })));
const OwnerDashboard = lazy(() => import("./dashboard").then((module) => ({ default: module.OwnerDashboard })));

interface CartLine {
  productId: string;
  unit: ProductUnit;
  name: string;
  qty: string;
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

/** "stok 120 kg ≈ 3 sak" / "Habis" */
function stockText(p: Product, stock: number | undefined): string {
  if (stock === undefined) return `dasar ${p.baseUnit}`;
  if (stock <= 0) return "Habis";
  const fmt = (n: number, d: number) => n.toLocaleString("id-ID", { maximumFractionDigits: d });
  const big = p.units
    .filter((u) => Number(u.conversion) > 1)
    .sort((x, y) => Number(y.conversion) - Number(x.conversion))
    .find((u) => stock >= Number(u.conversion));
  return `stok ${fmt(stock, 4)} ${p.baseUnit}` + (big ? ` ≈ ${fmt(stock / Number(big.conversion), 1)} ${big.unit}` : "");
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
      notifySuccess("Berhasil keluar");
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
  const menuDraftKey = sessionDraftKey(me.id, "active-menu");
  const [tab, setTab] = useState<Tab>(() => {
    const saved = readSessionDraft<Tab | null>(menuDraftKey, null);
    return saved && tabs.some(([id]) => id === saved) ? saved : tabs[0]![0];
  });
  useEffect(() => saveSessionDraft(menuDraftKey, tab), [menuDraftKey, tab]);
  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement | null>(null);
  const kasirVisited = useRef(false);
  const pembelianVisited = useRef(false);
  const stokVisited = useRef(false);
  const masterVisited = useRef(false);
  if (tab === "kasir") kasirVisited.current = true;
  if (tab === "pembelian") pembelianVisited.current = true;
  if (tab === "stok") stokVisited.current = true;
  if (tab === "master") masterVisited.current = true;

  useEffect(() => {
    if (!menuOpen) return;
    function closeOnPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !headerRef.current?.contains(event.target)) setMenuOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("pointerdown", closeOnPointerDown);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnPointerDown);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);

  return (
    <div className="app">
      <header ref={headerRef}>
        <div className="header-brand">
          {tabs.length > 1 && (
            <button
              type="button"
              className="menu-toggle"
              aria-label={menuOpen ? "Tutup menu navigasi" : "Buka menu navigasi"}
              aria-controls="primary-navigation"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              {menuOpen ? "✕" : "☰"}
            </button>
          )}
          <strong>{tabs.find(([id]) => id === tab)?.[1] ?? "Kasir"}</strong>
        </div>
        <nav id="primary-navigation" className={menuOpen ? "nav-pills open" : "nav-pills"} aria-label="Navigasi utama" aria-hidden={!menuOpen}>
          {tabs.map(([id, label]) => (
            <button
              type="button"
              key={id}
              className={tab === id ? "pill on" : "pill"}
              onClick={() => {
                setTab(id);
                saveSessionDraft(menuDraftKey, id);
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
      {tab === "dashboard" && <Suspense fallback={<div className="center">Memuat dashboard…</div>}><OwnerDashboard /></Suspense>}
      {kasirVisited.current && (
        <div className={`menu-keepalive ${tab === "kasir" ? "menu-active" : ""}`} hidden={tab !== "kasir"}>
          <Kasir active={tab === "kasir"} />
        </div>
      )}
      {tab === "riwayat" && <Suspense fallback={<div className="center">Memuat riwayat…</div>}><Riwayat me={me} /></Suspense>}
      {tab === "piutang" && <Suspense fallback={<div className="center">Memuat piutang…</div>}><Piutang /></Suspense>}
      {pembelianVisited.current && <div className={`menu-keepalive ${tab === "pembelian" ? "menu-active" : ""}`} hidden={tab !== "pembelian"}><Suspense fallback={<div className="center">Memuat pembelian…</div>}><Pembelian me={me} /></Suspense></div>}
      {stokVisited.current && <div className={`menu-keepalive ${tab === "stok" ? "menu-active" : ""}`} hidden={tab !== "stok"}><Suspense fallback={<div className="center">Memuat stok…</div>}><Stok me={me} /></Suspense></div>}
      {masterVisited.current && <div className={`menu-keepalive ${tab === "master" ? "menu-active" : ""}`} hidden={tab !== "master"}><Suspense fallback={<div className="center">Memuat master…</div>}><Master me={me} /></Suspense></div>}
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
      notifySuccess("Berhasil masuk");
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal masuk", err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-layout">
        <section className="login-panel" aria-labelledby="login-heading">
          <div className="login-brand">
            <span className="login-brand-mark" aria-hidden="true">M</span>
            <span>Multi UOM</span>
          </div>
          <div className="login-panel-heading">
            <h1 id="login-heading">Masuk</h1>
            <p>Masuk ke akun toko Anda.</p>
          </div>
          <form className="login-form" onSubmit={submit}>
            <label>
              ID toko
              <input autoComplete="organization" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="contoh: toko-sentosa" required />
            </label>
            <label>
              Email
              <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nama@toko.com" required />
            </label>
            <label>
              Password
              <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Masukkan password" required />
            </label>
            {error && <p className="login-error" role="alert">{error}</p>}
            <button className="login-submit" disabled={busy}>{busy ? "Memproses…" : "Masuk"}<span aria-hidden="true">→</span></button>
          </form>
          <p className="login-help">Butuh akses? Hubungi pemilik toko.</p>
        </section>
      </div>
    </div>
  );
}

function Kasir({ active }: { active: boolean }) {
  const [q, setQ] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<{ id: string; code: string; name: string; isDefault: boolean; isActive: boolean }[]>([]);
  const [saleWarehouseId, setSaleWarehouseId] = useState("");
  const [stockByProduct, setStockByProduct] = useState<Record<string, number>>({});
  const [undoCart, setUndoCart] = useState<CartLine[] | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [customerQ, setCustomerQ] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [quickCustomerOpen, setQuickCustomerOpen] = useState(false);
  const [quickCustomerName, setQuickCustomerName] = useState("");
  const [quickCustomerPhone, setQuickCustomerPhone] = useState("");
  const [quickCustomerBusy, setQuickCustomerBusy] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [addedUnitId, setAddedUnitId] = useState<string | null>(null);
  const [cartBump, setCartBump] = useState(false);
  const addAnimationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [discount, setDiscount] = useState("");
  const [payment, setPayment] = useState("");
  const [paymentTouched, setPaymentTouched] = useState(false);
  const [method, setMethod] = useState("cash");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SaleReceipt | null>(null);
  const saleId = useRef<string | null>(null);
  const errRef = useRef<HTMLDivElement | null>(null);
  const receiptRef = useRef<HTMLDivElement | null>(null);
  const payRef = useRef<() => void>(() => {});
  const productSearchRequest = useRef(0);
  const customerSearchRequest = useRef(0);
  const stockSearchRequest = useRef(0);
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
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!active) return;
      if (e.key === "F2") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
      if (e.key === "F9") {
        e.preventDefault();
        payRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  const stockProductKey = useMemo(
    () => [...new Set([...products.map((product) => product.id), ...cart.map((line) => line.productId)])].sort().join(","),
    [products, cart],
  );

  useEffect(() => {
    const requestId = ++stockSearchRequest.current;
    if (!active || !saleWarehouseId || !stockProductKey) {
      setStockByProduct({});
      return;
    }
    const params = new URLSearchParams({ warehouseId: saleWarehouseId, productIds: stockProductKey });
    api<StockListResponse>(`/stock?${params.toString()}`)
      .then(({ items }) => {
        if (requestId !== stockSearchRequest.current) return;
        const map: Record<string, number> = {};
        for (const row of items) map[row.productId] = Number(row.qtyBase ?? 0);
        setStockByProduct(map);
      })
      .catch(() => {});
    return () => {
      if (requestId === stockSearchRequest.current) stockSearchRequest.current++;
    };
  }, [stockProductKey, saleWarehouseId, active]);

  useEffect(() => {
    if (!active) return;
    const requestId = ++productSearchRequest.current;
    const t = setTimeout(() => {
      api<Product[]>(`/products?limit=50&sort=popular&q=${encodeURIComponent(q)}`)
        .then((result) => {
          if (requestId === productSearchRequest.current) setProducts(result);
        })
        .catch((err) => {
          if (requestId === productSearchRequest.current) setError((err as Error).message);
        });
    }, 200);
    return () => {
      clearTimeout(t);
      if (requestId === productSearchRequest.current) productSearchRequest.current++;
    };
  }, [q, active]);

  useEffect(() => {
    const requestId = ++customerSearchRequest.current;
    if (!active || !customerQ.trim()) {
      setCustomers([]);
      return;
    }
    const t = setTimeout(() => {
      api<Customer[]>(`/customers?q=${encodeURIComponent(customerQ)}`)
        .then((result) => {
          if (requestId === customerSearchRequest.current) setCustomers(result);
        })
        .catch(() => {});
    }, 200);
    return () => {
      clearTimeout(t);
      if (requestId === customerSearchRequest.current) customerSearchRequest.current++;
    };
  }, [customerQ, active]);

  const tier = customer?.tier ?? tiers.find((t) => t.isDefault)?.code ?? tiers[0]?.code ?? "";

  async function createCustomerFromCheckout(event: FormEvent) {
    event.preventDefault();
    const name = quickCustomerName.trim();
    if (!name) return;
    setQuickCustomerBusy(true);
    try {
      const created = await api<{ id: string }>("/customers", {
        method: "POST",
        body: JSON.stringify({ name, phone: quickCustomerPhone.trim(), tier: "ECER", creditLimit: 0, paymentTermDays: 0 }),
      });
      const createdCustomer: Customer = {
        id: created.id,
        name,
        phone: quickCustomerPhone.trim() || null,
        creditLimit: "0",
        paymentTermDays: 0,
        tier: "ECER",
        isActive: true,
      };
      setCustomer(createdCustomer);
      setCustomers([]);
      setCustomerQ("");
      setQuickCustomerOpen(false);
      setQuickCustomerName("");
      setQuickCustomerPhone("");
      notifySuccess("Pelanggan ditambahkan dan dipilih", name);
    } catch (err) {
      setError((err as Error).message);
      notifyError("Gagal menambahkan pelanggan", err);
    } finally {
      setQuickCustomerBusy(false);
    }
  }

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
    vibrateForAction();
    setResult(null);
    setUndoCart(null);
    notifySuccess(`${p.name} ditambahkan ke keranjang`, `Satuan: ${unit.unit}`);
    setAddedUnitId(unit.id);
    setCartBump(true);
    if (addAnimationTimer.current) clearTimeout(addAnimationTimer.current);
    addAnimationTimer.current = setTimeout(() => {
      setAddedUnitId(null);
      setCartBump(false);
      addAnimationTimer.current = null;
    }, 460);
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
    const item = cart[i];
    setCart((c) => c.filter((_, j) => j !== i));
    if (item) notifySuccess(`${item.name} dihapus dari keranjang`);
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
        const message = found.length ? "Ada beberapa produk yang cocok, pilih dari daftar." : `Produk atau barcode "${raw.trim()}" tidak ditemukan.`;
        setError(message);
        notifyError("Produk tidak dapat ditambahkan", message);
        return;
      }
      if (!priceAt(hit.u, "1", tier)) {
        const message = `Harga ${hit.p.name} (${hit.u.unit}) belum di-set.`;
        setError(message);
        notifyError("Produk tidak dapat ditambahkan", message);
        return;
      }
      add(hit.p, hit.u);
      setQ("");
      searchRef.current?.focus();
    } catch (err) {
      setError((err as Error).message);
      notifyError("Pencarian produk gagal", err);
    }
  }

  async function checkout() {
    if (!totals || !cart.length) return;
    vibrateForAction();
    const receiptTab = openReceiptTab();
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
      const receipt: SaleReceipt = {
        ...res,
        subtotal: totals.subtotal,
        discount: totals.discount,
        received: String(paid),
        methodLabel,
        customerName: customer?.name,
        printedAt: new Date().toLocaleString("id-ID"),
        lines: cart.map((l) => ({
          name: l.name,
          unit: l.unit.unit,
          qty: l.qty,
          unitPrice: priceAt(l.unit, l.qty, tier) ?? "0.00",
          total: lineAt(l.unit, l.qty, tier) ?? "0.00",
        })),
      };
      let receiptOpened = false;
      if (receiptTab && !receiptTab.closed) {
        try {
          showReceiptTab(receiptTab, receipt, receiptPaperWidth);
          receiptOpened = true;
        } catch {
          receiptTab.close();
        }
      }
      setResult(receiptOpened ? null : receipt);
      notifySuccess(
        "Transaksi berhasil disimpan",
        receiptOpened ? `Nota ${res.invoiceNo}` : `Nota ${res.invoiceNo} · tab struk diblokir, preview ada di halaman kasir`,
      );
      setCart([]);
      setUndoCart(null);
      setQ("");
      setDiscount("");
      setPayment("");
      setPaymentTouched(false);
      setCustomer(null);
      setCustomerQ("");
      saleId.current = null;
      searchRef.current?.focus();
    } catch (err) {
      receiptTab?.close();
      const message = (err as Error).message;
      setError(message);
      notifyError("Transaksi gagal", message);
    } finally {
      setBusy(false);
    }
  }

  const [copiedReceipt, setCopiedReceipt] = useState(false);
  const [receiptPaperWidth, setReceiptPaperWidth] = useState<ReceiptPaperWidth>(getReceiptPaperWidth);
  const [showAllProducts, setShowAllProducts] = useState(false);
  const grand = Number(totals?.total ?? 0);
  const paid = payment === "" ? grand : Number(payment);
  const nonCashOver = method !== "cash" && paid > grand;
  const canPay = !!totals && cart.length > 0 && !busy && !nonCashOver;
  payRef.current = () => {
    if (canPay) void checkout();
  };
  // pecahan terdekat di atas total (pembulatan ke 5rb / 10rb / 50rb / 100rb), maksimal 3
  const quickAmounts = (() => {
    if (!totals || grand <= 0) return [];
    const out = new Set<number>();
    for (const d of [5000, 10000, 50000, 100000]) {
      const v = Math.ceil(grand / d) * d;
      if (v > grand) out.add(v);
    }
    return [...out].sort((a, b) => a - b).slice(0, 3);
  })();
  const singleWarehouse = warehouses.length <= 1;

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
                if (e.key === "Escape") {
                  setQ("");
                  setError("");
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
                Menampilkan {showAllProducts ? products.length : 10} dari {products.length} produk (terlaris 30 hari)
              </span>
              <button type="button" className="link-btn" onClick={() => setShowAllProducts((v) => !v)}>
                {showAllProducts ? "Top 10 terlaris" : `Tampilkan semua (${products.length})`}
              </button>
            </div>
          )}
          <div className={q.trim() ? "products searching" : "products"}>
            {(q.trim() || showAllProducts ? products : products.slice(0, 10)).map((p) => {
              const price = (u: ProductUnit) => priceAt(u, "1", tier);
              const main = p.units.find((u) => u.isDefaultSale && price(u)) ?? p.units.find((u) => price(u));
              const stock = stockByProduct[p.id];
              const out = typeof stock === "number" && stock <= 0;
              const others = p.units.filter((u) => u.id !== main?.id);
              return (
                <div className={out ? "pcard is-out" : "pcard"} key={p.id}>
                  <button type="button" className="pcard-main" disabled={!main} onClick={() => main && add(p, main)}>
                    <span className="pcard-name">{p.name}</span>
                    <span className="pcard-price">{main ? `${rupiah(price(main)!)} / ${main.unit}` : "harga belum di-set"}</span>
                    <small className="pcard-meta">
                      {p.sku} · {stockText(p, stock)}
                    </small>
                  </button>
                  {others.length > 0 && (
                    <div className="pcard-units">
                      {others.map((u) => (
                        <button type="button" key={u.id} disabled={!price(u)} onClick={() => add(p, u)}>
                          + {u.unit} <span>{price(u) ? rupiah(price(u)!) : "—"}</span>
                        </button>
                      ))}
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
              Keranjang{cart.length > 0 ? <span className={cartBump ? "cart-count cart-count-bump" : "cart-count"}>{cart.length} item</span> : null}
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
                  notifySuccess("Keranjang dikosongkan");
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
                    notifySuccess("Keranjang dipulihkan");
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
                <div className={addedUnitId === l.unit.id ? "cartline cartline-added" : "cartline"} key={l.unit.id}>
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
                    <input type="number" min="0.0001" step="0.0001" aria-label={`Jumlah ${l.name}`} value={l.qty} onChange={(e) => setQty(i, e.target.value)} />
                  </div>
                  <span className="cartline-total">{lineAt(l.unit, l.qty, tier) ? rupiah(lineAt(l.unit, l.qty, tier)!) : "—"}</span>
                  <button type="button" onClick={() => remove(i)} title="Hapus item" aria-label={`Hapus ${l.name} dari keranjang`}>
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          {!singleWarehouse && (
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
                <button
                  type="button"
                  className="customer-quick-toggle"
                  onClick={() => {
                    setQuickCustomerName(customerQ.trim());
                    setQuickCustomerPhone("");
                    setQuickCustomerOpen((open) => !open);
                  }}
                >
                  + Tambah pelanggan baru
                </button>
                {quickCustomerOpen && (
                  <form className="customer-quick-form" onSubmit={(event) => void createCustomerFromCheckout(event)}>
                    <strong>Pelanggan baru</strong>
                    <label>Nama<input value={quickCustomerName} onChange={(event) => setQuickCustomerName(event.target.value)} maxLength={120} autoComplete="name" required /></label>
                    <label>Nomor telepon (opsional)<input type="tel" inputMode="tel" value={quickCustomerPhone} onChange={(event) => setQuickCustomerPhone(event.target.value)} maxLength={30} autoComplete="tel" /></label>
                    <small className="muted">Profil dibuat sebagai pelanggan ecer tanpa fasilitas piutang.</small>
                    <div className="customer-quick-actions">
                      <button type="button" onClick={() => setQuickCustomerOpen(false)} disabled={quickCustomerBusy}>Batal</button>
                      <button type="submit" className="pay" disabled={quickCustomerBusy || !quickCustomerName.trim()}>{quickCustomerBusy ? "Menyimpan…" : "Simpan & pilih"}</button>
                    </div>
                  </form>
                )}
              </>
            )}
          </div>

          <div className="field">
            <label>Diskon total (Rp)</label>
            <input type="number" min="0" value={discount} onChange={(e) => setDiscount(e.target.value)} />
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
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    payRef.current();
                  }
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

          {method === "cash" && quickAmounts.length > 0 && (
            <div className="quickpay" role="group" aria-label="Nominal cepat">
              <button
                type="button"
                className="is-exact"
                onClick={() => {
                  setPayment(totals?.total ?? "");
                  setPaymentTouched(false);
                }}
              >
                Uang pas
              </button>
              {quickAmounts.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => {
                    setPaymentTouched(true);
                    setPayment(String(amt));
                  }}
                >
                  {rupiah(amt)}
                </button>
              ))}
            </div>
          )}

          <div className={cart.length ? "paybar" : "paybar is-empty"}>
            <div className="totals">
              {totals && Number(totals.discount) > 0 && (
                <>
                  <div>
                    <span>Subtotal</span>
                    <span>{rupiah(totals.subtotal)}</span>
                  </div>
                  <div>
                    <span>Diskon</span>
                    <span>−{rupiah(totals.discount)}</span>
                  </div>
                </>
              )}
              <div className="grand">
                <b>Total</b>
                <b>{totals ? rupiah(totals.total) : "—"}</b>
              </div>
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
          <button className="pay" disabled={!canPay} onClick={checkout}>
            {busy ? "Menyimpan…" : "Bayar (F9)"}
          </button>
          <small className="kbd-hint">F2 cari · Enter di kolom Bayar = bayar · Esc bersihkan</small>
          </div>

          {result && (
            <div className="receipt" ref={receiptRef}>
              <ReceiptPrintBrand />
              <div className="receipt-head">
                <h3>Struk</h3>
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
                        `Nota: ${result.invoiceNo}`,
                        `Waktu: ${result.printedAt}`,
                        ...(result.customerName ? [`Pelanggan: ${result.customerName}`] : []),
                        `Metode: ${result.methodLabel}`,
                        ...result.lines.map((l) => `${l.name}: ${l.qty} ${l.unit} x ${rupiah(l.unitPrice)} = ${rupiah(l.total)}`),
                        `Subtotal: ${rupiah(result.subtotal)}`,
                        ...(Number(result.discount) > 0 ? [`Diskon: -${rupiah(result.discount)}`] : []),
                        `Total: ${rupiah(result.total)}`,
                        `Diterima: ${rupiah(result.received)}`,
                      ];
                      if (Number(result.change) > 0) lines.push(`Kembali: ${rupiah(result.change)}`);
                      if (Number(result.outstanding) > 0) lines.push(`Piutang: ${rupiah(result.outstanding)}`);
                      navigator.clipboard?.writeText(lines.join("\n")).then(() => {
                        setCopiedReceipt(true);
                        setTimeout(() => setCopiedReceipt(false), 1800);
                        notifySuccess("Struk berhasil disalin");
                      }).catch((err: unknown) => notifyError("Struk gagal disalin", err));
                    }}
                  >
                    {copiedReceipt ? "Tersalin" : "Salin Struk"}
                  </button>
                  <button type="button" onClick={() => { notifySuccess("Membuka pratinjau cetak"); printReceipt(receiptRef.current, receiptPaperWidth); }}>
                    Cetak
                  </button>
                </div>
              </div>
              <p className="muted">
                {result.invoiceNo} · {result.printedAt} · {result.methodLabel}
                {result.customerName ? ` · ${result.customerName}` : ""}
              </p>
              {result.lines.map((l, i) => (
                <div className="rline" key={i}>
                  <span>
                    {l.name}
                    <small className="receipt-item-meta">{l.qty} {l.unit} × {rupiah(l.unitPrice)}</small>
                  </span>
                  <span>{rupiah(l.total)}</span>
                </div>
              ))}
              <div className="rline">
                <span>Subtotal</span>
                <span>{rupiah(result.subtotal)}</span>
              </div>
              {Number(result.discount) > 0 && <div className="rline"><span>Diskon</span><span>-{rupiah(result.discount)}</span></div>}
              <div className="rline receipt-total">
                <b>Total</b>
                <b>{rupiah(result.total)}</b>
              </div>
              <div className="rline"><span>Diterima</span><span>{rupiah(result.received)}</span></div>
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
              <ReceiptPrintFooter />
            </div>
          )}
        </section>
      </main>
    </>
  );
}
