import { useEffect, useRef, useState } from "react";
import { rupiah } from "./lib";

export interface DailyPoint {
  day: string;
  total: string;
  count: number;
}

export interface TopProduct {
  id: string;
  sku: string;
  name: string;
  baseUnit: string;
  qtyBase: string;
  revenue: string;
}

export interface OverdueData {
  receivables: {
    total: string;
    count: number;
    items: {
      saleId: string;
      invoiceNo: string;
      customer: string | null;
      dueDate: string;
      outstanding: string;
      daysLate: number;
    }[];
  };
  payables: { total: string; count: number };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

function parseDay(s: string) {
  const [y, m, d] = s.split("-").map(Number);
  return { y: y ?? 0, m: (m ?? 1) - 1, d: d ?? 1 };
}

function fmtDay(s: string) {
  const { y, m, d } = parseDay(s);
  return `${d} ${MONTHS[m]} ${y}`;
}

/** 1.500.000 -> "1,5 jt" (khusus label sumbu grafik) */
function compact(n: number) {
  const f = (v: number, digits: number) => v.toFixed(digits).replace(/\.0$/, "").replace(".", ",");
  if (n >= 1e9) return `${f(n / 1e9, 1)} mlr`;
  if (n >= 1e6) return `${f(n / 1e6, 1)} jt`;
  if (n >= 1e3) return `${f(n / 1e3, 0)} rb`;
  return String(n);
}

/** langkah sumbu Y yang "bulat" supaya 4 garis bantu rapi */
function niceStep(peak: number) {
  if (peak <= 0) return 1;
  const raw = peak / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const pick = [1, 2, 2.5, 5, 10].find((k) => k * mag >= raw) ?? 10;
  return pick * mag;
}

/** lebar wadah, dipantau terus supaya grafik ikut menyesuaikan */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export function SalesChart({ data }: { data: DailyPoint[] }) {
  const [wrapRef, width] = useWidth();
  const values = data.map((p) => Number(p.total));
  const peak = Math.max(0, ...values);

  const W = Math.max(width, 300);
  const H = 240;
  const L = 52;
  const R = 8;
  const T = 14;
  const B = 30;
  const plotW = W - L - R;
  const plotH = H - T - B;
  const step = niceStep(peak);
  const top = step * 4;
  const slot = plotW / Math.max(data.length, 1);
  const barW = Math.min(slot * 0.62, 44);
  const y = (v: number) => T + plotH - (v / top) * plotH;

  return (
    <section className="dash-panel is-wide">
      <h3>Penjualan 14 Hari Terakhir</h3>
      <div className="dash-chart-wrap" ref={wrapRef}>
        {peak === 0 ? (
          <div className="dash-empty">Belum ada penjualan pada periode ini.</div>
        ) : width > 0 ? (
          <svg
            className="dash-chart"
            width={W}
            height={H}
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label="Grafik batang penjualan harian"
          >
            {[0, 1, 2, 3, 4].map((i) => {
              const v = step * i;
              return (
                <g key={i}>
                  <line className="grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
                  <text x={L - 6} y={y(v) + 4} textAnchor="end">
                    {compact(v)}
                  </text>
                </g>
              );
            })}
            {data.map((p, i) => {
              const v = Number(p.total);
              const { y: yy, m, d } = parseDay(p.day);
              const x = L + slot * i + (slot - barW) / 2;
              const h = (v / top) * plotH;
              const weekday = new Date(yy, m, d).toLocaleDateString("id-ID", { weekday: "long" });
              const isLast = i === data.length - 1;
              const showLabel = slot >= 34 || (data.length - 1 - i) % 2 === 0;
              return (
                <g key={p.day}>
                  <rect
                    className={`bar${isLast ? " is-today" : ""}`}
                    x={x}
                    y={y(v)}
                    width={barW}
                    height={Math.max(h, v > 0 ? 2 : 0)}
                    rx={3}
                  >
                    <title>{`${weekday}, ${d} ${MONTHS[m]}: ${rupiah(p.total)} · ${p.count} nota`}</title>
                  </rect>
                  {showLabel && (
                    <text x={x + barW / 2} y={H - 10} textAnchor="middle">
                      {`${d}/${m + 1}`}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        ) : null}
      </div>
    </section>
  );
}

export function TopProducts({ items }: { items: TopProduct[] }) {
  const max = Math.max(0, ...items.map((i) => Number(i.revenue)));
  return (
    <section className="dash-panel">
      <h3>Produk Terlaris (30 Hari)</h3>
      {items.length === 0 ? (
        <div className="dash-empty">Belum ada penjualan.</div>
      ) : (
        <ol className="dash-rank">
          {items.map((it, i) => (
            <li key={it.id}>
              <div className="dash-rank-head">
                <span>
                  <b>{i + 1}.</b> {it.name}
                </span>
                <b>{rupiah(it.revenue)}</b>
              </div>
              <div className="dash-bar is-primary" aria-hidden="true">
                <i style={{ width: `${max > 0 ? (Number(it.revenue) / max) * 100 : 0}%` }} />
              </div>
              <small className="muted">
                {it.sku} · {Number(it.qtyBase).toLocaleString("id-ID", { maximumFractionDigits: 4 })} {it.baseUnit}
              </small>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function OverduePanel({ data }: { data: OverdueData }) {
  const { receivables: rec, payables: pay } = data;
  return (
    <section className="dash-panel">
      <h3>Lewat Jatuh Tempo</h3>
      <div className="dash-split">
        <div>
          <span className="muted">Piutang terlambat</span>
          <b className={rec.count > 0 ? "tag-late" : ""}>{rupiah(rec.total)}</b>
          <small className="muted">{rec.count} nota</small>
        </div>
        <div>
          <span className="muted">Hutang terlambat</span>
          <b className={pay.count > 0 ? "tag-late" : ""}>{rupiah(pay.total)}</b>
          <small className="muted">{pay.count} PO</small>
        </div>
      </div>
      <div className="dash-table-wrap">
        <table className="list">
          <thead>
            <tr>
              <th>Nota / Pelanggan</th>
              <th>Jatuh tempo</th>
              <th>Sisa</th>
            </tr>
          </thead>
          <tbody>
            {rec.items.map((it) => (
              <tr key={it.saleId}>
                <td>
                  <b>{it.invoiceNo}</b>
                  <div className="muted">{it.customer ?? "-"}</div>
                </td>
                <td>
                  {fmtDay(it.dueDate)}
                  <div>
                    <span className="tag-late">telat {it.daysLate} hari</span>
                  </div>
                </td>
                <td>{rupiah(it.outstanding)}</td>
              </tr>
            ))}
            {rec.items.length === 0 && (
              <tr>
                <td colSpan={3} className="dash-empty">
                  Tidak ada piutang yang lewat jatuh tempo.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
