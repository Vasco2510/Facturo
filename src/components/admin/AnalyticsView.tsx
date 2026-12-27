import { useEffect, useState } from 'react';
import { repo } from '../../data';
import { ANALYTICS_DAYS, businessAnalytics, changeLabel, hourRange, type Analytics } from '../../domain/analytics';
import { localDayKey } from '../../domain/closing';
import { parseVisitLog, VISIT_LOG_KEY } from '../../domain/liveCart';
import { formatPEN } from '../../domain/money';
import { Section, StatCard } from '../facturo';

const dayLabel = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const pctText = (n: number) => `${n.toLocaleString('es-PE')} %`;

/**
 * Bloque 261 (Etapa Z, fase 2): Finanzas › Análisis. Las cifras clave de los últimos 30 días contra los 30 anteriores.
 * Lee las ventas y productos del repositorio y el registro de visitas del carrito en vivo de este equipo.
 */
export function AnalyticsView() {
  const [a, setA] = useState<Analytics | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    Promise.all([repo.listSales(1_000_000), repo.listProducts()])
      .then(([sales, products]) => {
        if (!alive) return;
        const visits = typeof localStorage === 'undefined' ? [] : parseVisitLog(localStorage.getItem(VISIT_LOG_KEY));
        setA(businessAnalytics({ sales, products, visits, today: localDayKey(new Date().toISOString()) }));
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);
  if (failed) return <p className="error">No se pudieron leer las ventas. Revisa la conexión y vuelve a entrar.</p>;
  if (!a) return <p className="muted" role="status">Calculando…</p>;
  return <AnalyticsReport a={a} />;
}

/** El reporte ya calculado (separado para la prueba de humo). */
export function AnalyticsReport({ a }: { a: Analytics }) {
  const max = Math.max(1, ...a.perDay.map((d) => d.netCents));
  const best = a.perDay.reduce((b, d) => (d.netCents > b.netCents ? d : b), a.perDay[0] ?? { day: a.to, netCents: 0, count: 0 });
  return (
    <div className="analytics">
      <p className="muted">Del {dayLabel(a.from)} al {dayLabel(a.to)} (últimos {ANALYTICS_DAYS} días), comparado con los {ANALYTICS_DAYS} días anteriores. Sin ventas anuladas y restando devoluciones.</p>

      <div className="analytics-kpis">
        <StatCard label="Ventas" value={formatPEN(a.sales.value)} hint={changeLabel(a.sales)} />
        <StatCard label="Ticket promedio" value={formatPEN(a.ticket.value)} hint={`${a.count.value} ventas · ${changeLabel(a.ticket)}`} />
        <StatCard
          label="Ganancia bruta"
          value={formatPEN(a.margin.cents)}
          hint={a.margin.pct == null ? 'Carga el costo de tus productos para verla.' : `${pctText(a.margin.pct)} de margen${a.margin.coveragePct < 100 ? ` · solo el ${pctText(a.margin.coveragePct)} de lo vendido tiene costo` : ''}`}
        />
        <StatCard label="Plata parada en productos" value={formatPEN(a.stalledValueCents)} hint={`${a.stalled.length} producto${a.stalled.length === 1 ? '' : 's'} con stock y sin ventas en ${ANALYTICS_DAYS} días`} tone={a.stalledValueCents > 0 ? 'aviso' : undefined} />
      </div>

      <Section title="Ventas por día" description={best.netCents > 0 ? `El mejor día fue el ${dayLabel(best.day)} con ${formatPEN(best.netCents)}.` : 'Todavía no hay ventas en este periodo.'}>
        <div className="analytics-bars" role="img" aria-label={`Ventas por día del ${dayLabel(a.from)} al ${dayLabel(a.to)}. Total ${formatPEN(a.sales.value)}.`}>
          {a.perDay.map((d) => (
            <span key={d.day} className="analytics-bar" style={{ height: `${Math.max(2, Math.round((d.netCents / max) * 100))}%` }} title={`${dayLabel(d.day)}: ${formatPEN(d.netCents)} (${d.count} ventas)`} />
          ))}
        </div>
        <div className="analytics-axis muted" aria-hidden="true"><span>{dayLabel(a.from)}</span><span>{dayLabel(a.to)}</span></div>
        <details>
          <summary>Ver la tabla por día</summary>
          <table className="analytics-table">
            <thead><tr><th scope="col">Día</th><th scope="col">Ventas</th><th scope="col">Monto</th></tr></thead>
            <tbody>
              {a.perDay.filter((d) => d.count).map((d) => (
                <tr key={d.day}><td>{dayLabel(d.day)}</td><td>{d.count}</td><td>{formatPEN(d.netCents)}</td></tr>
              ))}
            </tbody>
          </table>
        </details>
      </Section>

      <div className="analytics-grid">
        <Section title="Productos que más ganancia dejan">
          {a.topProfit.length ? (
            <ol className="analytics-list">
              {a.topProfit.map((p) => (
                <li key={p.productId}><span>{p.name}</span><strong>{formatPEN(p.marginCents)}</strong><small className="muted">{p.quantity} vendidos{p.marginPct != null ? ` · margen ${pctText(p.marginPct)}` : ''}</small></li>
              ))}
            </ol>
          ) : (
            <p className="muted">Sin datos: carga el costo de tus productos (Vitrina › Productos o desde la factura).</p>
          )}
        </Section>

        <Section title="Horas pico" description={a.peak ? `El momento más fuerte: ${a.peak.weekday} ${hourRange(a.peak.hour)}.` : undefined}>
          {a.topHours.length ? (
            <ol className="analytics-list">
              {a.topHours.map((h) => (
                <li key={h.hour}><span>{hourRange(h.hour)}</span><strong>{formatPEN(h.netCents)}</strong><small className="muted">{h.count} ventas · {pctText(h.sharePct)} del total</small></li>
              ))}
            </ol>
          ) : (
            <p className="muted">Todavía no hay ventas en este periodo.</p>
          )}
        </Section>

        <Section title="Cómo te pagan">
          {a.payments.length ? (
            <ul className="analytics-list analytics-share">
              {a.payments.map((p) => (
                <li key={p.method}>
                  <span>{p.label}</span><strong>{formatPEN(p.cents)}</strong>
                  <span className="analytics-meter" aria-hidden="true"><span style={{ width: `${p.sharePct}%` }} /></span>
                  <small className="muted">{pctText(p.sharePct)} · {p.count} pagos</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Todavía no hay pagos en este periodo.</p>
          )}
        </Section>

        <Section title="Productos parados" description="Con stock, activos y sin ninguna venta en 30 días: candidatos a oferta (Vitrina › Precios y ofertas).">
          {a.stalled.length ? (
            <ul className="analytics-list">
              {a.stalled.slice(0, 8).map((s) => (
                <li key={s.productId}><span>{s.name}</span><strong>{s.valueCents == null ? 'sin costo' : formatPEN(s.valueCents)}</strong><small className="muted">stock {s.stock}{s.lastSaleAt ? ` · última venta ${dayLabel(localDayKey(s.lastSaleAt))}` : ' · nunca se vendió'}</small></li>
              ))}
            </ul>
          ) : (
            <p className="muted">Ningún producto parado. Bien.</p>
          )}
        </Section>

        <Section title="Clientes que miraron su compra en vivo" description="Del registro de este equipo (el QR de la Caja).">
          <p>
            <strong>{a.live.carts}</strong> compras vistas por <strong>{a.live.devices}</strong> celulares
            {a.live.viewedPct != null ? ` · ${pctText(a.live.viewedPct)} de las ventas` : ''}.
          </p>
          {a.live.brands.length > 0 && <p className="muted">Marcas: {a.live.brands.map((b) => `${b.brand} (${b.count})`).join(', ')}.</p>}
        </Section>
      </div>
    </div>
  );
}
