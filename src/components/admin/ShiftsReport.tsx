import { useEffect, useState } from 'react';
import { localDayKey } from '../../domain/closing';
import { formatPEN } from '../../domain/money';
import { differenceLabel, type CashShift } from '../../domain/shifts';
import { shiftReport, shiftsToCsv } from '../../domain/shiftReport';
import { repo } from '../../data';
import { downloadText } from '../../export/download';

const daysAgo = (n: number) => localDayKey(new Date(Date.now() - n * 86_400_000).toISOString());
const when = (iso: string) => new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });

/** Admin › Reportes › Turnos (bloque 96): cuánto faltó o sobró en cada cierre de caja, por cajero. */
export function ShiftsReport() {
  const [from, setFrom] = useState(() => daysAgo(29));
  const [to, setTo] = useState(() => daysAgo(0));
  const [shifts, setShifts] = useState<CashShift[] | null>(null);
  useEffect(() => {
    void repo.listShifts(100_000).then(setShifts);
  }, []);
  const r = shifts && from <= to ? shiftReport(shifts, from, to) : null;

  return (
    <section className="reports">
      <div className="row wrap">
        <label className="field">Desde <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field">Hasta <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button type="button" disabled={!r?.shifts.length} onClick={() => r && downloadText(`turnos_${from}_${to}.csv`, shiftsToCsv(r))}>Exportar CSV</button>
      </div>
      {from > to && <p className="error">La fecha "desde" es posterior a "hasta".</p>}
      {r && r.shifts.length === 0 && <p className="muted">No hay turnos cerrados en esas fechas.</p>}
      {r && r.shifts.length > 0 && (
        <>
          <div className="stats">
            <div className="card"><small>Turnos</small><strong>{r.total.shifts}</strong><small className="muted">{r.total.exact} cuadraron exacto</small></div>
            <div className="card"><small>Faltó</small><strong>{formatPEN(r.total.shortCents)}</strong></div>
            <div className="card"><small>Sobró</small><strong>{formatPEN(r.total.overCents)}</strong></div>
          </div>
          <table>
            <thead><tr><th>Cajero</th><th>Turnos</th><th>Faltó</th><th>Sobró</th><th>Neto</th></tr></thead>
            <tbody>
              {r.byCashier.map((c) => (
                <tr key={c.cashier}>
                  <td>{c.cashier}</td>
                  <td>{c.shifts}{c.exact > 0 && <small className="muted"> ({c.exact} exactos)</small>}</td>
                  <td>{formatPEN(c.shortCents)}</td>
                  <td>{formatPEN(c.overCents)}</td>
                  <td>{differenceLabel(c.netCents, formatPEN)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>Cierres</h3>
          <ul className="sales">
            {r.shifts.slice(0, 200).map((s) => (
              <li key={s.id} className={s.closed!.differenceCents < 0 ? 'warn' : ''}>
                <div className="row">
                  <span>{when(s.closed!.at)} · {s.openedBy}{s.closed!.by !== s.openedBy ? ` (cerró ${s.closed!.by})` : ''}</span>
                  <strong>{differenceLabel(s.closed!.differenceCents, formatPEN)}</strong>
                </div>
                <small className="muted">
                  Esperado {formatPEN(s.closed!.expectedCents)} · contado {formatPEN(s.closed!.countedCents)} · {s.closed!.salesCount} ventas
                  {s.closed!.note ? ` · ${s.closed!.note}` : ''}
                </small>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
