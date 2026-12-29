import { useEffect, useState } from 'react';
import { accountingSummary, accountingToCsv, monthLabel, recentMonths, shiftMonth, type AccountingRow, type AccountingSummary } from '../../domain/accounting';
import { localDayKey } from '../../domain/closing';
import { formatPEN } from '../../domain/money';
import { PAYMENT_METHODS } from '../../domain/payment';
import { repo } from '../../data';
import { downloadText } from '../../export/download';
import { PageHeader } from '../facturo';

const thisMonth = () => localDayKey(new Date().toISOString()).slice(0, 7);
const dayLabel = (d: string) => (d === 'TOTAL' ? 'Total del mes' : d.slice(8, 10));

/** Admin › Reportes › Para el contador: un mes, una fila por día, con base, IGV, anuladas y devoluciones. */
export function AccountingReport() {
  const [month, setMonth] = useState(thisMonth);
  const [summary, setSummary] = useState<AccountingSummary | null>(null);

  useEffect(() => {
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    let alive = true;
    repo.listSales(1_000_000).then((sales) => {
      if (alive) setSummary(accountingSummary(sales, month));
    });
    return () => {
      alive = false;
    };
  }, [month]);

  const usedMethods = summary ? PAYMENT_METHODS.filter((m) => summary.total.byMethod[m.id] !== 0) : [];
  const rowView = (r: AccountingRow) => (
    <tr key={r.day} className={r.day === 'TOTAL' ? 'total-row' : undefined}>
      <td>{dayLabel(r.day)}</td>
      <td>{r.salesCount}</td>
      <td>{formatPEN(r.baseCents)}</td>
      <td>{formatPEN(r.igvCents)}</td>
      <td>{formatPEN(r.totalCents)}</td>
      <td>{r.voidedCount ? `${r.voidedCount} · ${formatPEN(r.voidedCents)}` : ''}</td>
      <td>{r.refundsCount ? `${r.refundsCount} · ${formatPEN(r.refundsCents)}` : ''}</td>
      <td>{formatPEN(r.netCents)}</td>
      {usedMethods.map((m) => <td key={m.id}>{formatPEN(r.byMethod[m.id])}</td>)}
    </tr>
  );

  return (
    <section className="reports accounting">
      <PageHeader title="Para el contador" description="Un mes, una fila por día: base, IGV, anuladas y devoluciones. Descárgalo en CSV para tu contador." />
      <div className="row wrap">
        <button type="button" onClick={() => setMonth((m) => shiftMonth(m, -1))} aria-label="Mes anterior">‹</button>
        {/* Bloque 212 (T7): lista con los meses en español; <input type="month"> salía en el idioma del navegador. */}
        <label className="field">Mes
          <select value={month} onChange={(e) => setMonth(e.target.value)}>
            {(recentMonths(thisMonth()).includes(month) ? recentMonths(thisMonth()) : [month, ...recentMonths(thisMonth())]).map((m) => (
              <option key={m} value={m}>{monthLabel(m)}</option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => setMonth((m) => shiftMonth(m, 1))} aria-label="Mes siguiente">›</button>
        <button type="button" disabled={!summary?.days.length} onClick={() => summary && downloadText(`contador_${summary.month}.csv`, accountingToCsv(summary))}>
          Exportar CSV
        </button>
      </div>
      {summary && summary.month === month && (
        <>
          <div className="stats">
            <div className="card"><small>Base imponible</small><strong>{formatPEN(summary.total.baseCents)}</strong></div>
            <div className="card"><small>IGV</small><strong>{formatPEN(summary.total.igvCents)}</strong></div>
            <div className="card"><small>Devuelto</small><strong>{formatPEN(summary.total.refundsCents)}</strong></div>
            <div className="card"><small>Neto</small><strong>{formatPEN(summary.total.netCents)}</strong></div>
          </div>
          {summary.days.length === 0 ? (
            <p className="muted">No hay ventas ni devoluciones en ese mes.</p>
          ) : (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Día</th><th>Ventas</th><th>Base</th><th>IGV</th><th>Total</th><th>Anuladas</th><th>Devueltas</th><th>Neto</th>
                    {usedMethods.map((m) => <th key={m.id}>{m.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {summary.days.map(rowView)}
                  {rowView(summary.total)}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted">
            Las ventas cuentan el día en que se hicieron y las devoluciones el día en que se devolvió. Las anuladas no
            suman. Es un resumen interno para el contador: no reemplaza la boleta electrónica.
          </p>
        </>
      )}
    </section>
  );
}
