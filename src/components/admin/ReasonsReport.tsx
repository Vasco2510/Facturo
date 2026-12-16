import { useEffect, useState } from 'react';
import { localDayKey } from '../../domain/closing';
import { formatPEN } from '../../domain/money';
import { REASON_KIND_LABEL, reasonsReport, reasonsToCsv, type ReasonsReport as Report } from '../../domain/reasons';
import { repo } from '../../data';
import { downloadText } from '../../export/download';

const daysAgo = (n: number) => localDayKey(new Date(Date.now() - n * 86_400_000).toISOString());
const qty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3));

/** Admin › Reportes › Devoluciones (bloque 93): por qué se devuelve o se anula, y qué se devuelve más. */
export function ReasonsReport() {
  const [from, setFrom] = useState(() => daysAgo(29));
  const [to, setTo] = useState(() => daysAgo(0));
  const [report, setReport] = useState<Report | null>(null);

  useEffect(() => {
    if (from > to) return;
    let alive = true;
    repo.listSales(1_000_000).then((sales) => alive && setReport(reasonsReport(sales, from, to)));
    return () => {
      alive = false;
    };
  }, [from, to]);

  return (
    <section className="reports">
      <div className="row wrap">
        <label className="field">Desde <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field">Hasta <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button type="button" disabled={!report?.reasons.length} onClick={() => report && downloadText(`motivos_${from}_${to}.csv`, reasonsToCsv(report))}>
          Exportar CSV
        </button>
      </div>
      {from > to && <p className="error">La fecha "desde" es posterior a "hasta".</p>}
      {report && from <= to && (
        <>
          <div className="stats">
            <div className="card"><small>Devoluciones</small><strong>{report.returns.count}</strong><small className="muted">{formatPEN(report.returns.amountCents)} reembolsado</small></div>
            <div className="card"><small>Anulaciones</small><strong>{report.voids.count}</strong><small className="muted">{formatPEN(report.voids.amountCents)} en ventas</small></div>
          </div>
          {report.reasons.length === 0 ? (
            <p className="muted">No hubo devoluciones ni anulaciones en esas fechas.</p>
          ) : (
            <table>
              <thead><tr><th>Motivo</th><th>Tipo</th><th>Veces</th><th>Monto</th></tr></thead>
              <tbody>
                {report.reasons.map((r) => (
                  <tr key={r.kind + r.reason}>
                    <td>{r.reason}</td>
                    <td>{REASON_KIND_LABEL[r.kind]}</td>
                    <td>{r.count}</td>
                    <td>{formatPEN(r.amountCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {report.products.length > 0 && (
            <>
              <h3>Productos más devueltos</h3>
              <table>
                <thead><tr><th>Producto</th><th>Veces</th><th>Cant.</th><th>Reembolsado</th></tr></thead>
                <tbody>
                  {report.products.slice(0, 20).map((p) => (
                    <tr key={p.productId}>
                      <td>{p.name}</td>
                      <td>{p.times}</td>
                      <td>{qty(p.quantity)}</td>
                      <td>{formatPEN(p.amountCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </section>
  );
}
