import { useEffect, useState } from 'react';
import { localDayKey } from '../../domain/closing';
import { formatPEN } from '../../domain/money';
import { purchasesReport, purchasesToCsv } from '../../domain/purchases';
import { repo } from '../../data';
import { downloadText } from '../../export/download';

const daysAgo = (n: number) => localDayKey(new Date(Date.now() - n * 86_400_000).toISOString());
const when = (iso: string) => new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });
const qty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3));

/** Inventario › Compras: ingresos de mercadería por proveedor y documento, desde el kardex. */
export function PurchasesView() {
  const [from, setFrom] = useState(() => daysAgo(29));
  const [to, setTo] = useState(() => daysAgo(0));
  const [data, setData] = useState<ReturnType<typeof purchasesReport> | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (from > to) return;
    let alive = true;
    Promise.all([repo.listMovements(undefined, 1_000_000), repo.listProducts()]).then(([m, p]) => {
      if (alive) setData(purchasesReport(m, p, from, to));
    });
    return () => {
      alive = false;
    };
  }, [from, to]);

  return (
    <section>
      <div className="row wrap">
        <label className="field">Desde <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field">Hasta <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button type="button" disabled={!data?.purchases.length} onClick={() => data && downloadText(`compras_${from}_${to}.csv`, purchasesToCsv(data.purchases))}>Exportar CSV</button>
      </div>
      {from > to && <p className="error">La fecha "desde" es posterior a "hasta".</p>}
      {data && from <= to && (
        <>
          {data.purchases.length === 0 && <p className="muted">No hay ingresos de mercadería en esas fechas.</p>}
          {data.suppliers.length > 0 && (
            <table>
              <thead><tr><th>Proveedor</th><th>Compras</th><th>Última</th><th>Costo</th><th>Devuelto</th></tr></thead>
              <tbody>
                {data.suppliers.map((s) => (
                  <tr key={s.supplier}>
                    <td>{s.supplier}</td>
                    <td>{s.purchases}</td>
                    <td>{when(s.lastAt)}</td>
                    <td>{formatPEN(s.costCents)}{s.withoutCost > 0 && <small className="muted"> ({s.withoutCost} línea{s.withoutCost === 1 ? '' : 's'} sin costo)</small>}</td>
                    <td>{s.returns ? `${formatPEN(s.returnedCents)} (${s.returns})` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <ul className="customer-list">
            {data.purchases.map((g) => (
              <li key={g.key}>
                <button type="button" className="row-button" aria-expanded={open === g.key} onClick={() => setOpen(open === g.key ? null : g.key)}>
                  <span>{g.returned && <span className="badge">Devolución</span>} <strong>{g.supplier}</strong>{g.document && <small className="muted"> · doc. {g.document}</small>}</span>
                  <span>{when(g.at)} · {g.lines.length} producto{g.lines.length === 1 ? '' : 's'} · {formatPEN(g.costCents)}</span>
                </button>
                {open === g.key && (
                  <table>
                    <tbody>
                      {g.lines.map((l, i) => (
                        <tr key={i}><td>{l.name}</td><td>{qty(l.quantity)}</td><td>{l.costCents == null ? <small className="muted">sin costo</small> : formatPEN(l.costCents)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </li>
            ))}
          </ul>
          <p className="muted">El costo es el costo actual de cada producto (no se guarda el de cada compra), así que es una guía.</p>
        </>
      )}
    </section>
  );
}
