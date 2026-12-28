import { useEffect, useState } from 'react';
import { localDayKey } from '../../domain/closing';
import { daysLeftLabel, expirySummary, retireExpiredInput, type ExpiringLot, type ExpirySummary } from '../../domain/expiry';
import { formatPEN } from '../../domain/money';
import { repo } from '../../data';
import { useCan } from '../../session/SessionContext';
import { ConfirmDialog } from '../ConfirmDialog';

const qty = (q: number) => (Number.isInteger(q) ? String(q) : q.toFixed(3));
const day = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('es-PE', { dateStyle: 'medium' });

/**
 * Almacén › Inventario › Vencimientos (bloque 161): lotes vencidos y por vencer en 7/15/30 días con su valor a costo.
 * Lo que queda de cada lote sale del repaso FEFO de los movimientos (`domain/stockLots.ts`). «Retirar vencido» = merma
 * con motivo «vencido»; «Poner en oferta» lleva a Vitrina › Precios y ofertas.
 */
export function ExpiryView({ user, onOffer }: { user: string; onOffer?: () => void }) {
  const can = useCan();
  const [summary, setSummary] = useState<ExpirySummary | null>(null);
  const [reload, setReload] = useState(0);
  const [retiring, setRetiring] = useState<ExpiringLot | null>(null);
  const [message, setMessage] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([repo.listProducts(), repo.listMovements(undefined, 1_000_000)]).then(([p, m]) => {
      // listMovements devuelve lo más nuevo primero; el repaso de lotes va del más antiguo al más nuevo.
      if (alive) setSummary(expirySummary(p, [...m].reverse(), localDayKey(new Date().toISOString())));
    });
    return () => {
      alive = false;
    };
  }, [reload]);

  async function retire(lot: ExpiringLot) {
    setRetiring(null);
    try {
      const m = await repo.registerWaste(retireExpiredInput(lot, user));
      setMessage({ text: `Retirado: ${lot.name} −${qty(lot.remainingQty)} por vencido. Queda ${qty(m.stockAfter)}.`, kind: 'ok' });
      setReload((n) => n + 1);
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : 'No se pudo retirar', kind: 'error' });
    }
  }

  const canRetire = can('ajustar_stock');
  const total = summary ? summary.expiredCount + summary.soonCount : 0;

  return (
    <div className="card expiry">
      {summary && (
        <p>
          {total === 0
            ? 'Nada vencido ni por vencer en los próximos 30 días.'
            : `Valor en riesgo (a costo): ${formatPEN(summary.atRiskCents)} · ${summary.expiredCount} vencidos · ${summary.soonCount} por vencer en 30 días.`}
        </p>
      )}
      {message && <p className={message.kind === 'ok' ? 'ok' : 'error'} role="status">{message.text}</p>}
      {summary?.buckets.filter((b) => b.lots.length > 0).map((b) => (
        <section key={b.id} aria-label={b.label}>
          <h3>
            {b.label} ({b.lots.length}) · {formatPEN(b.valueCents)}
            {b.noCost > 0 && <small className="muted"> · {b.noCost} sin costo</small>}
          </h3>
          <div className="scroll">
            <table>
              <thead><tr><th>Producto</th><th>Vence</th><th>Queda</th><th>A costo</th><th>Recibido</th><th>Acción</th></tr></thead>
              <tbody>
                {b.lots.map((l) => (
                  <tr key={l.lotId} className={l.status === 'vencido' ? 'warn' : ''}>
                    <td>{l.name}</td>
                    <td>{day(l.expiresOn)}<small className="muted block">{daysLeftLabel(l.daysLeft)}</small></td>
                    <td>{qty(l.remainingQty)}</td>
                    <td>{l.valueCents != null ? formatPEN(l.valueCents) : '—'}</td>
                    <td>
                      {qty(l.receivedQty)} · {new Date(l.receivedAt).toLocaleDateString('es-PE', { dateStyle: 'short' })}
                      {(l.supplier || l.document) && <small className="muted block">{[l.supplier, l.document].filter(Boolean).join(' · ')}</small>}
                    </td>
                    <td>
                      {l.status === 'vencido'
                        ? canRetire && <button type="button" className="danger" onClick={() => setRetiring(l)}>Retirar vencido</button>
                        : onOffer && <button type="button" onClick={onOffer}>Poner en oferta</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <p className="muted">
        Cada venta descuenta del lote que vence primero. Las fechas se anotan al registrar una recepción (columna «Vence»).
      </p>
      {retiring && (
        <ConfirmDialog
          question={`¿Retirar ${qty(retiring.remainingQty)} de ${retiring.name} (venció el ${day(retiring.expiresOn)})? Se registra como merma por vencido.`}
          confirmLabel="Retirar vencido"
          danger
          onConfirm={() => void retire(retiring)}
          onCancel={() => setRetiring(null)}
        />
      )}
    </div>
  );
}
