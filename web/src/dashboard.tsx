import { useEffect, useState } from "react";
import { api } from "./api";
import { rupiah, tanggal } from "./lib";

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
}

export function OwnerDashboard() {
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  function load() {
    setLoading(true);
    setError("");
    api<DashboardSummary>("/dashboard/summary")
      .then(setData)
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div style={{ display: "grid", gap: 16, padding: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div>
          <h2 style={{ margin: 0 }}>Dashboard Owner</h2>
          <small className="muted">Ringkasan omzet, arus kas piutang/hutang, dan kondisi stok toko</small>
        </div>
        <button type="button" onClick={load} disabled={loading}>
          {loading ? "Memuat…" : "Muat Ulang"}
        </button>
      </div>

      {error && <div className="error">{error}</div>}

      {data && (
        <>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
              gap: 12,
            }}
          >
            <div className="card">
              <div className="muted">Penjualan Hari Ini</div>
              <b style={{ fontSize: "1.2rem" }}>{rupiah(data.salesToday.total)}</b>
              <div className="muted" style={{ fontSize: "0.82rem" }}>{data.salesToday.count} nota selesai</div>
            </div>
            <div className="card">
              <div className="muted">Penjualan 30 Hari</div>
              <b style={{ fontSize: "1.2rem" }}>{rupiah(data.sales30d.total)}</b>
              <div className="muted" style={{ fontSize: "0.82rem" }}>{data.sales30d.count} nota selesai</div>
            </div>
            <div className="card">
              <div className="muted">Pembelian 30 Hari</div>
              <b style={{ fontSize: "1.2rem" }}>{rupiah(data.purchases30d.total)}</b>
              <div className="muted" style={{ fontSize: "0.82rem" }}>{data.purchases30d.count} PO diterima</div>
            </div>
            <div className="card">
              <div className="muted">Piutang Aktif</div>
              <b style={{ fontSize: "1.2rem" }}>{rupiah(data.receivables.total)}</b>
              <div className="muted" style={{ fontSize: "0.82rem" }}>{data.receivables.count} nota belum lunas</div>
            </div>
            <div className="card">
              <div className="muted">Hutang Supplier Aktif</div>
              <b style={{ fontSize: "1.2rem" }}>{rupiah(data.payables.total)}</b>
              <div className="muted" style={{ fontSize: "0.82rem" }}>{data.payables.count} PO belum lunas</div>
            </div>
            <div className="card">
              <div className="muted">Estimasi Nilai Stok (HPP)</div>
              <b style={{ fontSize: "1.2rem" }}>{rupiah(data.inventory.estimatedCostValue)}</b>
              <div className="muted" style={{ fontSize: "0.82rem" }}>
                {data.inventory.activeProducts} produk aktif · {data.inventory.activeWarehouses} gudang ·{" "}
                <span className={data.inventory.lowStockCount > 0 ? "tag-late" : ""}>
                  {data.inventory.lowStockCount} stok menipis
                </span>
              </div>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
              gap: 16,
            }}
          >
            <section className="card">
              <h3 style={{ marginTop: 0 }}>Stok Menipis / Habis</h3>
              <table className="list">
                <thead>
                  <tr>
                    <th>Produk</th>
                    <th>Sisa Stok</th>
                    <th>Min. Stok</th>
                  </tr>
                </thead>
                <tbody>
                  {data.lowStockItems.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <b>{item.sku}</b> — {item.name}
                      </td>
                      <td>
                        <span className="tag-late">
                          {Number(item.qtyBase).toLocaleString("id-ID", { maximumFractionDigits: 4 })}
                        </span>
                      </td>
                      <td className="muted">
                        {Number(item.minStock).toLocaleString("id-ID", { maximumFractionDigits: 4 })}
                      </td>
                    </tr>
                  ))}
                  {data.lowStockItems.length === 0 && (
                    <tr>
                      <td colSpan={3} className="muted">Semua stok produk aman di atas batas minimum.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </section>

            <section className="card">
              <h3 style={{ marginTop: 0 }}>Transaksi Penjualan Terbaru</h3>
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
                      <td><b>{s.invoiceNo}</b></td>
                      <td className="muted">{tanggal(s.soldAt)}</td>
                      <td>{rupiah(s.total)}</td>
                      <td>{s.status === "void" ? <span className="tag-late">void</span> : s.status}</td>
                    </tr>
                  ))}
                  {data.recentSales.length === 0 && (
                    <tr>
                      <td colSpan={4} className="muted">Belum ada transaksi penjualan.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
