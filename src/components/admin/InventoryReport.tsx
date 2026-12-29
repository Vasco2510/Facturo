import { productLabel } from '../../domain/productProfile';
import { useEffect, useState } from 'react';
import { localDayKey } from '../../domain/closing';
import { daysWithoutSale, idleToCsv, inventoryToCsv, inventoryValuation, type InventoryValuation, type StockRow } from '../../domain/inventoryValue';
import { formatPEN } from '../../domain/money';
import { DEFAULT_DAYS_WINDOW, inventoryDays, inventoryDaysToCsv, type CategoryDaysRow } from '../../domain/inventoryDays';
import { repo } from '../../data';
import { downloadText } from '../../export/download';

const daysAgo = (n: number) => localDayKey(new Date(Date.now() - n * 86_400_000).toISOString());
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('es-PE') : 'nunca');

/** Reportes › Inventario: cuánto vale lo que hay, qué no se mueve y qué quedó en negativo. */
export function InventoryReport() {
  const [idleDays, setIdleDays] = useState(30);
  const [v, setV] = useState<InventoryValuation | null>(null);
  const [cats, setCats] = useState<CategoryDaysRow[]>([]);

  useEffect(() => {
    let alive = true;
    Promise.all([repo.listProducts(), repo.listSales(1_000_000)]).then(([products, sales]) => {
      if (!alive) return;
      setV(inventoryValuation(products, sales, daysAgo(idleDays)));
      setCats(inventoryDays(products, sales, daysAgo(0)));
    });
    return () => {
      alive = false;
    };
  }, [idleDays]);

  if (!v) return null;
  const list = (rows: StockRow[], extra: (r: StockRow) => string) => (
    <ul className="plain">
      {rows.slice(0, 50).map((r) => (
        <li key={r.product.id}>{productLabel(r.product)} <small className="muted">· {extra(r)}</small></li>
      ))}
      {rows.length > 50 && <li className="muted">y {rows.length - 50} más (están en el CSV)</li>}
    </ul>
  );
  return (
    <section>
      <div className="stats">
        <div className="card"><small>Valor al costo</small><strong>{formatPEN(v.atCostCents)}</strong></div>
        <div className="card"><small>Valor a precio de venta</small><strong>{formatPEN(v.atPriceCents)}</strong></div>
        <div className="card"><small>Sin costo cargado</small><strong>{v.withoutCost}</strong></div>
        <div className="card"><small>Stock negativo</small><strong>{v.negative.length}</strong></div>
      </div>
      {v.withoutCost > 0 && <p className="muted">{v.withoutCost} producto{v.withoutCost === 1 ? '' : 's'} con stock no tiene{v.withoutCost === 1 ? '' : 'n'} costo: el valor al costo no los incluye. Cárgalo en Productos.</p>}
      <div className="row wrap">
        <button type="button" onClick={() => downloadText(`inventario_${daysAgo(0)}.csv`, inventoryToCsv(v))}>Exportar CSV</button>
      </div>

      <h3>Stock negativo</h3>
      {v.negative.length === 0 ? <p className="muted">Ninguno.</p> : (
        <>
          <p className="muted">Se vendió más de lo registrado: falta ingresar mercadería o hacer un conteo en Inventario.</p>
          {list(v.negative, (r) => `stock ${r.product.stock}`)}
        </>
      )}

      <h3>Sin movimiento: sin ventas en los últimos</h3>
      <div className="row wrap">
        {[15, 30, 60, 90].map((d) => (
          <button key={d} type="button" className={idleDays === d ? 'selected' : ''} onClick={() => setIdleDays(d)}>{d} días</button>
        ))}
        {v.idle.length > 0 && <button type="button" onClick={() => downloadText(`sin_movimiento_${idleDays}d_${daysAgo(0)}.csv`, idleToCsv(v, daysAgo(0)))}>Exportar CSV</button>}
      </div>
      {v.idle.length === 0 ? <p className="muted">Todo lo que tiene stock se vendió en ese lapso.</p> : (
        <>
          <p>
            {v.idle.length} producto{v.idle.length === 1 ? '' : 's'} con stock sin vender: <strong>{formatPEN(v.idleAtCostCents)}</strong> al costo
            {v.idleWithoutCost > 0 && <small className="muted"> ({v.idleWithoutCost} sin costo cargado, no suman)</small>}. Primero los que más plata tienen parada.
          </p>
          {list(v.idle, (r) => {
            const days = daysWithoutSale(r.lastSoldAt, daysAgo(0));
            const value = r.valueAtCostCents == null ? 'sin costo' : formatPEN(r.valueAtCostCents);
            return `stock ${r.product.stock} · ${value} · última venta: ${when(r.lastSoldAt)}${days != null ? ` (hace ${days} días)` : ''}`;
          })}
        </>
      )}
      {cats.length > 0 && (
        <>
          <div className="row wrap">
            <h3>Días de inventario por categoría</h3>
            <button type="button" onClick={() => downloadText(`dias_inventario_${daysAgo(0)}.csv`, inventoryDaysToCsv(cats))}>Exportar CSV</button>
          </div>
          <p className="muted">Cuántos días alcanza el stock de hoy al ritmo de venta de los últimos {DEFAULT_DAYS_WINDOW} días (al costo actual).</p>
          <table>
            <thead><tr><th>Categoría</th><th>Stock al costo</th><th>Vendido por día</th><th>Días</th></tr></thead>
            <tbody>
              {cats.map((c) => (
                <tr key={c.category}>
                  <td>{c.category}{c.withoutCost > 0 && <small className="muted"> ({c.withoutCost} sin costo)</small>}</td>
                  <td>{formatPEN(c.stockAtCostCents)}</td>
                  <td>{formatPEN(c.soldCostPerDayCents)}</td>
                  <td>{c.days == null ? <small className="muted">sin ventas</small> : c.days}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
