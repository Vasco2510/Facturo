import { useEffect, useMemo, useState } from 'react';
import { repo } from '../../data';
import { localDayKey } from '../../domain/closing';
import { formatPEN } from '../../domain/money';
import {
  DEFAULT_UNSOLD_DAYS, productStats, rankProducts, STAT_METRICS, statsToCsv, UNSOLD_DAYS, unsoldFor,
  type ProductStat, type StatMetric, type StatOrder,
} from '../../domain/productStats';
import { productLabel } from '../../domain/productProfile';
import { CONFIDENCE_LABEL, projectSales, runningOut } from '../../domain/projection';
import type { Product, Sale } from '../../domain/types';
import { downloadText } from '../../export/download';
import { PageHeader, StatCard } from '../facturo';
import { SubViews } from '../SubViews';

const daysAgo = (n: number) => localDayKey(new Date(Date.now() - n * 86_400_000).toISOString());
const qty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3));
const ORDERS: readonly { id: StatOrder; label: string }[] = [
  { id: 'mas', label: 'Más vendidos' },
  { id: 'menos', label: 'Menos vendidos' },
];
const ALL = '';

/**
 * Almacén › Estadísticas (bloque 162): más y menos vendidos por unidades, monto o ganancia, lo que no se vende hace N
 * días, la clase ABC y el CSV, por período y categoría. Los cálculos están en `domain/productStats.ts`.
 */
export function ProductStatsView() {
  const [data, setData] = useState<{ sales: Sale[]; products: Product[] } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    Promise.all([repo.listSales(1_000_000), repo.listProducts()])
      .then(([sales, products]) => alive && setData({ sales, products }))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);
  return (
    <section>
      <PageHeader title="Estadísticas" description="Qué se vende más y qué menos, cuánto deja cada producto y qué está quieto en el estante." />
      {failed && <p className="error">No se pudieron leer las ventas. Revisa la conexión y vuelve a entrar.</p>}
      {!failed && !data && <p className="muted" role="status">Calculando…</p>}
      {data && <ProductStatsReport sales={data.sales} products={data.products} today={daysAgo(0)} />}
    </section>
  );
}

/** El reporte con sus filtros (separado para la prueba de humo). */
export function ProductStatsReport({ sales, products, today }: { sales: Sale[]; products: Product[]; today: string }) {
  const [from, setFrom] = useState(() => daysAgo(29));
  const [to, setTo] = useState(today);
  const [category, setCategory] = useState(ALL);
  const [metric, setMetric] = useState<StatMetric>('unidades');
  const [order, setOrder] = useState<StatOrder>('mas');
  const [unsoldDays, setUnsoldDays] = useState<number>(DEFAULT_UNSOLD_DAYS);
  const stats = useMemo(
    () => (from <= to ? productStats({ sales, products, from, to, today, ...(category ? { category } : {}) }) : null),
    [sales, products, from, to, today, category],
  );
  const ranking = stats ? rankProducts(stats.rows, metric, order, 10) : [];
  const unsold = stats ? unsoldFor(stats.rows, unsoldDays) : [];
  // Bloque 163: la proyección usa siempre las últimas semanas completas (no depende del período elegido).
  const proj = useMemo(() => projectSales({ sales, products, today }), [sales, products, today]);
  const soon = runningOut(proj, 14);
  const names = useMemo(() => new Map(products.map((p) => [p.id, productLabel(p)])), [products]);
  const stockOf = useMemo(() => new Map(products.map((p) => [p.id, p.stock])), [products]);

  return (
    <div className="product-stats">
      <div className="row wrap">
        <label className="field">Desde <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field">Hasta <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button type="button" onClick={() => { setFrom(daysAgo(6)); setTo(today); }}>7 días</button>
        <button type="button" onClick={() => { setFrom(daysAgo(29)); setTo(today); }}>30 días</button>
        <button type="button" onClick={() => { setFrom(daysAgo(89)); setTo(today); }}>90 días</button>
        <label className="field">
          Categoría
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value={ALL}>Todas</option>
            {stats?.categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
      </div>
      {from > to && <p className="error">La fecha «desde» es posterior a «hasta».</p>}
      {stats && (
        <>
          <div className="stat-cards">
            <StatCard label="Monto neto" value={formatPEN(stats.totals.netCents)} />
            <StatCard label="Unidades" value={qty(stats.totals.quantity)} />
            <StatCard
              label="Ganancia"
              value={formatPEN(stats.totals.marginCents)}
              hint={stats.totals.withoutCost ? `${stats.totals.withoutCost} producto${stats.totals.withoutCost === 1 ? '' : 's'} sin costo no entra${stats.totals.withoutCost === 1 ? '' : 'n'}` : undefined}
            />
            <StatCard label="Productos" value={stats.totals.sold} hint={`${stats.totals.notSold} sin ventas en el período`} />
          </div>

          <h2>Ranking</h2>
          <div className="row wrap">
            <SubViews label="Orden" options={ORDERS} value={order} onChange={setOrder} />
            <SubViews label="Según" options={STAT_METRICS} value={metric} onChange={setMetric} />
          </div>
          {ranking.length === 0 ? (
            <p className="muted">{metric === 'ganancia' ? 'Ningún producto con costo cargado en este período.' : 'No hay ventas en este período.'}</p>
          ) : (
            <StatTable rows={ranking} caption={`${order === 'mas' ? 'Más' : 'Menos'} vendidos por ${metric}`} numbered />
          )}

          <h2>Sin venta</h2>
          <div className="row wrap">
            <label className="field">
              Sin vender hace
              <select value={unsoldDays} onChange={(e) => setUnsoldDays(Number(e.target.value))}>
                {UNSOLD_DAYS.map((d) => <option key={d} value={d}>{d} días o más</option>)}
              </select>
            </label>
          </div>
          {unsold.length === 0 ? (
            <p className="muted">Todo lo que tiene stock se vendió en los últimos {unsoldDays} días.</p>
          ) : (
            <StatTable rows={unsold} caption={`Con stock y sin vender hace ${unsoldDays} días o más`} />
          )}

          <h2>Proyección</h2>
          <p className="muted">
            {CONFIDENCE_LABEL[proj.confidence]}: {proj.weeks ? `promedio de las últimas ${proj.weeks} semanas, con más peso a lo reciente y ajustado por día de la semana.` : 'menos de una semana de ventas, es solo una idea.'}
          </p>
          <div className="stat-cards">
            <StatCard label="Ganancia esperada hoy" value={formatPEN(proj.profit.day)} />
            <StatCard label="En la semana" value={formatPEN(proj.profit.week)} />
            <StatCard
              label="En el mes"
              value={formatPEN(proj.profit.month)}
              hint={proj.withoutCost ? `${proj.withoutCost} producto${proj.withoutCost === 1 ? '' : 's'} sin costo no entra${proj.withoutCost === 1 ? '' : 'n'}` : undefined}
            />
          </div>
          {soon.length === 0 ? (
            <p className="muted">Al ritmo de venta esperado, nada se acaba en los próximos 14 días.</p>
          ) : (
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- tabla con scroll en pantallas angostas (axe scrollable-region-focusable), como en Pedidos
            <div className="table-scroll" tabIndex={0} role="region" aria-label="Se acaba en 14 días">
              <table>
                <caption className="muted">Se acaba en 14 días o menos</caption>
                <thead><tr><th>Producto</th><th>Venta esperada</th><th>Stock</th><th>Se acaba</th></tr></thead>
                <tbody>
                  {soon.map((x) => (
                    <tr key={x.productId} className={x.daysToStockout === 0 ? 'warn' : ''}>
                      <td>{names.get(x.productId) ?? x.productId}</td>
                      <td>{qty(x.perDay)} por día<small className="muted block">{qty(x.week)} en la semana</small></td>
                      <td>{qty(stockOf.get(x.productId) ?? 0)}</td>
                      <td>{x.daysToStockout === 0 ? 'ya no hay' : x.daysToStockout === 1 ? 'mañana' : `en ${x.daysToStockout} días`}<small className="muted block">{x.stockoutOn}</small></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="row end">
            <button type="button" disabled={!stats.rows.length} onClick={() => downloadText(`estadisticas_${from}_${to}.csv`, statsToCsv(stats.rows))}>
              Exportar CSV
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function StatTable({ rows, caption, numbered }: { rows: ProductStat[]; caption: string; numbered?: boolean }) {
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- tabla con scroll en pantallas angostas (axe scrollable-region-focusable), como en Pedidos
    <div className="table-scroll" tabIndex={0} role="region" aria-label={caption}>
      <table>
        <caption className="muted">{caption}</caption>
        <thead>
          <tr>
            {numbered && <th>#</th>}
            <th>Producto</th><th>ABC</th><th>Unidades</th><th>Monto</th><th>Ganancia</th><th>Stock</th><th>Última venta</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.productId}>
              {numbered && <td>{i + 1}</td>}
              <td>{r.name}<small className="muted block">{r.category}</small></td>
              <td>{r.cls}</td>
              <td>{qty(r.quantity)}</td>
              <td>{formatPEN(r.netCents)}</td>
              <td>{r.marginCents == null ? '—' : formatPEN(r.marginCents)}{r.marginPct != null && <small className="muted block">{r.marginPct} %</small>}</td>
              <td>{qty(r.stock)}</td>
              <td>{r.lastSoldOn ? `hace ${r.daysSinceSale} días` : 'nunca'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
