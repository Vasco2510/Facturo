import { useEffect, useMemo, useState } from 'react';
import { localDayKey } from '../../domain/closing';
import { formatPEN } from '../../domain/money';
import { wasteLabel, wasteReport, wasteToCsv } from '../../domain/waste';
import type { Product, StockMovement } from '../../domain/types';
import { downloadText } from '../../export/download';
import { repo } from '../../data';

const daysAgo = (n: number) => localDayKey(new Date(Date.now() - n * 86_400_000).toISOString());
const monthStart = () => daysAgo(0).slice(0, 8) + '01';

/** Reporte de mermas por motivo y producto, en un período (bloque 62). */
export function WasteReport({ refresh }: { refresh: number }) {
  const [data, setData] = useState<{ products: Product[]; movements: StockMovement[] } | null>(null);
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(() => daysAgo(0));
  useEffect(() => {
    Promise.all([repo.listProducts(), repo.listMovements(undefined, 1_000_000)]).then(([products, movements]) => setData({ products, movements }));
  }, [refresh]);
  const r = useMemo(() => (data ? wasteReport(data.movements, data.products, from, to, localDayKey) : null), [data, from, to]);
  if (!r) return <p className="muted">Cargando…</p>;
  return (
    <div className="card">
      <div className="row wrap">
        <strong>Mermas del período</strong>
        <label className="field">Desde <input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="field">Hasta <input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <button type="button" disabled={!r.rows.length} onClick={() => downloadText(`mermas_${from}_${to}.csv`, wasteToCsv(r))}>Exportar CSV</button>
      </div>
      {r.supplierReturns.count > 0 && (
        <p>
          Devuelto a proveedores (aparte de las mermas): <strong>{formatPEN(r.supplierReturns.costCents)}</strong>{' '}
          <small className="muted">
            ({r.supplierReturns.count} línea{r.supplierReturns.count === 1 ? '' : 's'}
            {r.supplierReturns.withoutCost ? `, ${r.supplierReturns.withoutCost} sin costo` : ''}; el detalle está en Compras)
          </small>
        </p>
      )}
      {r.rows.length === 0 ? (
        <p className="muted">Sin mermas en este período.</p>
      ) : (
        <>
          <p>
            Costo perdido: <strong>{formatPEN(r.totalCostCents)}</strong>
            {r.withoutCost ? <small className="muted"> · {r.withoutCost} registro{r.withoutCost === 1 ? '' : 's'} sin costo, no suman</small> : null}
          </p>
          <ul className="plain">
            {r.byReason.map((x) => (
              <li key={x.reason}>{wasteLabel(x.reason)}: {x.count} registro{x.count === 1 ? '' : 's'} · {formatPEN(x.costCents)}</li>
            ))}
          </ul>
          <table>
            <thead>
              <tr><th>Producto</th><th>Motivo</th><th>Cantidad</th><th>Costo</th></tr>
            </thead>
            <tbody>
              {r.rows.map((x) => (
                <tr key={`${x.productId}|${x.reason}`}>
                  <td>{x.name}</td>
                  <td>{wasteLabel(x.reason)}</td>
                  <td>{x.quantity}</td>
                  <td>{x.costCents == null ? 'sin costo' : formatPEN(x.costCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
