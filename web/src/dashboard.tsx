import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { notifyError, notifySuccess } from "./feedback";
import { rupiah, tanggal } from "./lib";
import { OverduePanel, SalesChart, TopProducts, type DailyPoint, type OverdueData, type TopProduct } from "./dashboard-charts";

interface DashboardSummary {
  salesToday: { total: string; count: number };
  sales30d: { total: string; count: number };
  purchases30d: { total: string; count: number };
  receivables: { total: string; count: number };
  payables: { total: string; count: number };
  inventory: {
    estimatedCostValue: string;
    lowStockCount: number;
    activeProducts: number;
    activeWarehouses: number;
  };
  lowStockItems: {
    id: string;
    sku: string;
    name: string;
    qtyBase: string;
    minStock: string;
  }[];
  recentSales: {
    id: string;
    invoiceNo: string;
    total: string;
    status: string;
    soldAt: string;
  }[];
  salesDaily: DailyPoint[];
  topProducts30d: TopProduct[];
  overdue: OverdueData;
}

const REFRESH_MS = 60_000;

const fmtQty = (v: string) => Number(v).toLocaleString("id-ID", { maximumFractionDigits: 4 });

function Kpi({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub: React.ReactNode;
  tone?: "primary" | "warn";
}) {
  return (
    <div className={`dash-kpi${tone ? ` is-${tone}` : ""}`}>
      <span className="dash-kpi-label">{label}</span>
      <span className="dash-kpi-value">{value}</span>
      <span className="dash-kpi-sub">{sub}</span>
    </div>
  );
}

function KpiSkeleton({ count }: { count: number }) {
  return (
    <div className="dash-kpis">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="dash-kpi dash-skeleton" />
      ))}
    </div>
  );
}

function StockBar({ qty, min }: { qty: number; min: number }) {
  const pct = min > 0 ? Math.max(0, Math.min(100, (qty / min) * 100)) : 0;
  return (
    <div className={`dash-bar${qty <= 0 ? " is-out" : ""}`} aria-hidden="true">
      <i style={{ width: `${qty <= 0 ? 100 : pct}%` }} />
    </div>
  );
}

export function OwnerDashboard() {
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const load = useCallback((silent = false, showFeedback = false) => {
    if (!silent) setLoading(true);
    setError("");
    api<DashboardSummary>("/dashboard/summary")
      .then((d) => {
        setData(d);
        setUpdatedAt(new Date());
        if (showFeedback) notifySuccess("Dashboard diperbarui");
      })
      .catch((err) => {
        setError((err as Error).message);
        if (showFeedback) notifyError("Gagal memuat dashboard", err);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(() => {
      if (!document.hidden) load(true);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <div className="dash">
      <div className="dash-head">
        <div>
          <h2>Dashboard Owner</h2>
          <small className="muted">Ringkasan omzet, arus kas piutang/hutang, dan kondisi stok toko</small>
        </div>
        <div className="dash-actions">
          {updatedAt && (
            <small className="muted">
              Diperbarui {updatedAt.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
            </small>
          )}
          <button type="button" onClick={() => load(false, true)} disabled={loading}>
            {loading ? "Memuat…" : "Muat Ulang"}
          </button>
        </div>
      </div>

      {error && <div className="error">{error}</div>}

      {!data && loading && (
        <>
          <KpiSkeleton count={3} />
          <KpiSkeleton count={3} />
        </>
      )}

      {data && (
        <>
          <section>
            <h3 className="dash-group-title">Penjualan &amp; Pembelian</h3>
            <div className="dash-kpis">
              <Kpi
                tone="primary"
                label="Penjualan Hari Ini"
                value={rupiah(data.salesToday.total)}
                sub={`${data.salesToday.count} nota selesai`}
              />
              <Kpi
                label="Penjualan 30 Hari"
                value={rupiah(data.sales30d.total)}
                sub={`${data.sales30d.count} nota selesai`}
              />
              <Kpi
                label="Pembelian 30 Hari"
                value={rupiah(data.purchases30d.total)}
                sub={`${data.purchases30d.count} PO diterima`}
              />
            </div>
          </section>

          <section>
            <h3 className="dash-group-title">Arus Kas</h3>
            <div className="dash-kpis">
              <Kpi
                label="Piutang Aktif"
                value={rupiah(data.receivables.total)}
                sub={`${data.receivables.count} nota belum lunas`}
              />
              <Kpi
                label="Hutang Supplier Aktif"
                value={rupiah(data.payables.total)}
                sub={`${data.payables.count} PO belum lunas`}
              />
            </div>
          </section>

          <section>
            <h3 className="dash-group-title">Persediaan</h3>
            <div className="dash-kpis">
              <Kpi
                label="Estimasi Nilai Stok (HPP)"
                value={rupiah(data.inventory.estimatedCostValue)}
                sub={`${data.inventory.activeProducts} produk aktif · ${data.inventory.activeWarehouses} gudang`}
              />
              <Kpi
                tone={data.inventory.lowStockCount > 0 ? "warn" : undefined}
                label="Stok Menipis / Habis"
                value={`${data.inventory.lowStockCount} produk`}
                sub={data.inventory.lowStockCount > 0 ? "Perlu restok" : "Semua stok aman"}
              />
            </div>
          </section>

          <div className="dash-panels">
            <SalesChart data={data.salesDaily} />
            <TopProducts items={data.topProducts30d} />
            <OverduePanel data={data.overdue} />
            <section className="dash-panel">
              <h3>Stok Menipis / Habis</h3>
              <div className="dash-table-wrap">
                <table className="list">
                  <thead>
                    <tr>
                      <th>Produk</th>
                      <th>Sisa</th>
                      <th>Min.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.lowStockItems.map((item) => {
                      const qty = Number(item.qtyBase);
                      const min = Number(item.minStock);
                      return (
                        <tr key={item.id}>
                          <td>
                            <b>{item.sku}</b> — {item.name}
                            <StockBar qty={qty} min={min} />
                          </td>
                          <td>
                            <span className="tag-late">{qty <= 0 ? "Habis" : fmtQty(item.qtyBase)}</span>
                          </td>
                          <td className="muted">{fmtQty(item.minStock)}</td>
                        </tr>
                      );
                    })}
                    {data.lowStockItems.length === 0 && (
                      <tr>
                        <td colSpan={3} className="dash-empty">
                          Semua stok produk aman di atas batas minimum.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="dash-panel">
              <h3>Transaksi Penjualan Terbaru</h3>
              <div className="dash-table-wrap">
                <table className="list">
                  <thead>
                    <tr>
                      <th>Nota</th>
                      <th>Waktu</th>
                      <th>Total</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentSales.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <b>{s.invoiceNo}</b>
                        </td>
                        <td className="muted">{tanggal(s.soldAt)}</td>
                        <td>{rupiah(s.total)}</td>
                        <td>
                          {s.status === "void" ? (
                            <span className="dash-badge void">Void</span>
                          ) : (
                            <span className="dash-badge ok">{s.status === "completed" ? "Selesai" : s.status}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {data.recentSales.length === 0 && (
                      <tr>
                        <td colSpan={4} className="dash-empty">
                          Belum ada transaksi penjualan.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
