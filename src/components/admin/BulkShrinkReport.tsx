import { useEffect, useMemo, useState } from 'react';
import { repo } from '../../data';
import { bulkShrinkReport, SHRINK_ALERT_LABEL } from '../../domain/bulkShrink';
import { localDayKey } from '../../domain/closing';
import { formatPEN } from '../../domain/money';
import type { Product, Sale, StockMovement } from '../../domain/types';

const daysAgo = (n: number) => localDayKey(new Date(Date.now() - n * 86_400_000).toISOString());
const monthStart = () => daysAgo(0).slice(0, 8) + '01';
const kg = (n: number) => `${n} kg`;

/** Merma y margen del granel (bloque 153): lo vendido estimado contra lo comprado y lo contado, por producto en kg. */
export function BulkShrinkReport({ refresh }: { refresh: number }) {
  const [data, setData] = useState<{ products: Product[]; sales: Sale[]; movements: StockMovement[] } | null>(null);
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(() => daysAgo(0));
  useEffect(() => {
    Promise.all([repo.listProducts(), repo.listSales(), repo.listMovements(undefined, 1_000_000)]).then(([products, sales, movements]) => setData({ products, sales, movements }));
  }, [refresh]);
  const r = useMemo(() => (data ? bulkShrinkReport(data.products, data.sales, data.movements, from, to, localDayKey) : null), [data, from, to]);
  if (!r) return <p className="muted">Cargando…</p>;
  return (
    <div className="card bulk-shrink">
      <div className="row wrap">
        <strong>Merma y margen del granel</strong>
        <label className="field">Desde <input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="field">Hasta <input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
      </div>
      <p className="muted">Lo vendido es una estimación (pesos, montos y porciones). La merma real sale de las mermas con motivo y de lo que corrigen los conteos.</p>
      {r.rows.length === 0 ? (
        <p className="muted">Sin ventas ni mermas de productos a granel en este período.</p>
      ) : (
        <>
          <p>
            Cobrado: <strong>{formatPEN(r.totalRevenueCents)}</strong> · Costo de lo que salió: <strong>{formatPEN(r.totalCostCents)}</strong>
            {r.withoutCost ? <small className="muted"> · {r.withoutCost} producto{r.withoutCost === 1 ? '' : 's'} sin costo, no suman</small> : null}
            {r.alerts ? <span className="error"> · {r.alerts} con aviso</span> : null}
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Producto</th><th>Comprado</th><th>Vendido</th><th>Merma real</th><th>Cobrado</th><th>Margen por kg</th><th>Avisos</th>
                </tr>
              </thead>
              <tbody>
                {r.rows.map((x) => (
                  <tr key={x.productId}>
                    <td>{x.name}</td>
                    <td className="num">{kg(x.boughtKg)}</td>
                    <td className="num">{kg(x.soldKg)}</td>
                    <td className="num">{kg(x.shrinkKg)}{x.shrinkKg > 0 ? ` (${x.shrinkPct} %)` : ''}</td>
                    <td className="num">{formatPEN(x.revenueCents)}</td>
                    <td className="num">
                      {x.marginPerKgCents == null ? '—' : `${formatPEN(x.marginPerKgCents)}${x.marginPctReal != null ? ` (${x.marginPctReal} %)` : ''}`}
                      {x.marginPctList != null && <small className="muted"> de lista {x.marginPctList} %</small>}
                    </td>
                    <td>
                      {x.alerts.length === 0 ? '—' : x.alerts.map((a) => (
                        <div key={a} className="error">{SHRINK_ALERT_LABEL[a]}{a === 'porcion-bajo-costo' ? `: ${x.badPortions.join(', ')}` : ''}</div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
