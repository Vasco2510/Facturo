import { useEffect, useState } from 'react';
import { localDayKey } from '../../domain/closing';
import { DEFAULT_WARN_DAYS, EXPIRY_WARN_DAYS, daysLeftLabel, expiringLots, type ExpiringLot } from '../../domain/expiry';
import { repo } from '../../data';

const WARN_KEY = 'pos-app/expiry-warn-days';
const qty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3));
const day = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('es-PE', { dateStyle: 'medium' });

function savedWarnDays(): number {
  const n = Number(globalThis.localStorage?.getItem(WARN_KEY));
  return (EXPIRY_WARN_DAYS as readonly number[]).includes(n) ? n : DEFAULT_WARN_DAYS;
}

/** Inventario › Vencimientos: lo que ya venció y lo que vence pronto, de las recepciones con fecha. */
export function ExpiryView() {
  const [warnDays, setWarnDays] = useState(savedWarnDays);
  const [lots, setLots] = useState<ExpiringLot[] | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([repo.listProducts(), repo.listMovements(undefined, 1_000_000)]).then(([p, m]) => {
      if (alive) setLots(expiringLots(p, m, localDayKey(new Date().toISOString()), warnDays));
    });
    return () => {
      alive = false;
    };
  }, [warnDays]);

  const expired = lots?.filter((l) => l.status === 'vencido') ?? [];
  const soon = lots?.filter((l) => l.status === 'pronto') ?? [];

  return (
    <div className="card expiry">
      <div className="row wrap">
        <label className="field">
          Avisar con
          <select
            value={warnDays}
            onChange={(e) => {
              const n = Number(e.target.value);
              setWarnDays(n);
              globalThis.localStorage?.setItem(WARN_KEY, String(n));
            }}
          >
            {EXPIRY_WARN_DAYS.map((d) => (
              <option key={d} value={d}>{d} días</option>
            ))}
          </select>
        </label>
      </div>
      {lots && lots.length === 0 && (
        <p className="muted">Nada vence en los próximos {warnDays} días. Las fechas se anotan al registrar una recepción (columna "Vence").</p>
      )}
      {expired.length > 0 && <LotTable title={`Vencidos (${expired.length})`} lots={expired} warn />}
      {soon.length > 0 && <LotTable title={`Vence pronto (${soon.length})`} lots={soon} />}
      <p className="muted">
        Como no se anota de qué recepción sale cada venta, se supone que se vende primero lo más antiguo: "podría quedar" es
        una estimación con el stock de hoy.
      </p>
    </div>
  );
}

function LotTable({ title, lots, warn }: { title: string; lots: ExpiringLot[]; warn?: boolean }) {
  return (
    <>
      <h3>{title}</h3>
      <div className="scroll">
        <table>
          <thead><tr><th>Producto</th><th>Vence</th><th>Podría quedar</th><th>Recibido</th></tr></thead>
          <tbody>
            {lots.map((l) => (
              <tr key={`${l.productId}-${l.receivedAt}`} className={warn ? 'warn' : ''}>
                <td>{l.name}</td>
                <td>{day(l.expiresOn)}<small className="muted block">{daysLeftLabel(l.daysLeft)}</small></td>
                <td>{qty(l.remainingQty)}</td>
                <td>{qty(l.receivedQty)} · {new Date(l.receivedAt).toLocaleDateString('es-PE', { dateStyle: 'short' })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
