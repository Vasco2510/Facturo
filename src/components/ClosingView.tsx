import type { CashMove } from '../domain/cashMoves';
import { useEffect, useMemo, useState } from 'react';
import { dailySummary, localDayKey } from '../domain/closing';
import { formatPEN, parsePEN } from '../domain/money';
import { paymentLabel } from '../domain/payment';
import type { Sale } from '../domain/types';
import type { CreditPayment } from '../domain/credit';
import { repo } from '../data';
import { ShiftPanel } from './ShiftPanel';
import { useSettings } from '../settings/SettingsContext';
import { goalProgress, goalText } from '../domain/dailyGoal';
import { yapeosOfDay, yapeReconcile } from '../domain/yapeInbox';
import { readInboxLink, useYapeos } from '../live/yapeInbox';

/**
 * Cierre de caja del día: lo vendido, por medio de pago y cajero, y el efectivo que debería haber.
 * Sin «ver el movimiento del día» (`showDay` = false, bloque 109) solo se ve el turno propio.
 */
export function ClosingView({ cashier = 'Caja 1', showDay = true }: { cashier?: string; showDay?: boolean }) {
  const { settings } = useSettings();
  const [sales, setSales] = useState<Sale[]>([]);
  const [day, setDay] = useState(() => localDayKey(new Date().toISOString()));
  const [float, setFloat] = useState('');
  const [counted, setCounted] = useState('');
  const [creditPayments, setCreditPayments] = useState<CreditPayment[]>([]);
  const [cashMoves, setCashMoves] = useState<CashMove[]>([]);

  useEffect(() => {
    repo.listSales(100000).then(setSales);
    repo.listCreditPayments().then(setCreditPayments);
    repo.listCashMoves().then(setCashMoves);
  }, []);

  const r = useMemo(() => dailySummary(sales, day, undefined, creditPayments, cashMoves), [sales, day, creditPayments, cashMoves]);
  const floatCents = float ? parsePEN(float) : 0;
  const countedCents = counted ? parsePEN(counted) : null;
  const expectedInDrawer = r.expectedCashCents + (floatCents ?? 0);
  const diff = countedCents != null ? countedCents - expectedInDrawer : null;
  // Bloque 267: yapeos avisados por el celular del negocio (si este equipo tiene el buzón).
  const [inbox] = useState(readInboxLink);
  const { read: yapeRead, error: yapeError } = useYapeos(inbox, 0, showDay, 30_000);
  const yapeDay = yapeRead ? yapeosOfDay(yapeRead.yapeos, day, localDayKey) : null;
  const yapeRegistered = (r.byMethod.find((m) => m.method === 'yape')?.netCents ?? 0) + (r.credit.paidByMethod.find((m) => m.method === 'yape')?.cents ?? 0);

  if (!showDay) {
    return (
      <section className="closing">
        <h2>Turno de caja</h2>
        <ShiftPanel user={cashier} sales={sales} />
        <p className="muted">El resumen del día lo ve quien tiene el permiso «Ver el movimiento del día».</p>
      </section>
    );
  }

  return (
    <section className="closing">
      <div className="row">
        <h2>Cierre de caja</h2>
        <input type="date" aria-label="Día" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
      </div>

      <div className="stats">
        <div className="card"><small>Ventas</small><strong>{r.count}</strong></div>
        <div className="card"><small>Vendido</small><strong>{formatPEN(r.grossCents)}</strong></div>
        <div className="card"><small>Devuelto</small><strong>{formatPEN(r.refundsCents)}</strong></div>
        <div className="card"><small>Neto</small><strong>{formatPEN(r.netCents)}</strong></div>
      </div>
      {settings.dailyGoalCents != null && (() => {
        const g = goalProgress(r.netCents, settings.dailyGoalCents);
        return g ? <p className={g.reached ? 'ok' : 'muted'}>{goalText(g)}</p> : null;
      })()}

      <h3>Por medio de pago</h3>
      <ShiftPanel user={cashier} sales={sales} />

      {r.byMethod.length ? (
        <table>
          <thead>
            <tr><th>Medio</th><th>Cobrado</th><th>Reembolsado</th><th>Neto</th></tr>
          </thead>
          <tbody>
            {r.byMethod.map((m) => (
              <tr key={m.method}>
                <td>{paymentLabel(m.method)}{m.method === 'fiado' ? <small className="muted"> (no entra dinero)</small> : null}</td>
                <td>{formatPEN(m.inCents)}</td>
                <td>{m.refundCents ? formatPEN(m.refundCents) : '—'}</td>
                <td><strong>{formatPEN(m.netCents)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">Sin ventas este día.</p>
      )}

      {(r.credit.soldCents !== 0 || r.credit.paidCount > 0) && (
        <>
          <h3>Fiado</h3>
          <p>
            Fiado hoy: <strong>{formatPEN(r.credit.soldCents)}</strong> · Abonos recibidos: <strong>{formatPEN(r.credit.paidCents)}</strong>
            {r.credit.paidCount ? <small className="muted"> ({r.credit.paidByMethod.map((m) => `${paymentLabel(m.method)} ${formatPEN(m.cents)}`).join(', ')})</small> : null}
          </p>
          <p className="muted">Los abonos en efectivo ya están en lo que debería haber en caja.</p>
        </>
      )}

      {r.cashMoves.count > 0 && (
        <>
          <h3>Dinero que entró o salió sin ser venta</h3>
          <p>
            Entradas: <strong>{formatPEN(r.cashMoves.inCents)}</strong> · Salidas: <strong>{formatPEN(r.cashMoves.outCents)}</strong>{' '}
            <small className="muted">({r.cashMoves.count} movimiento{r.cashMoves.count === 1 ? '' : 's'}, ya en lo que debería haber en caja)</small>
          </p>
        </>
      )}

      {inbox && (
        <>
          <h3>Yapeos avisados por el celular</h3>
          {yapeDay ? (
            <>
              <p>
                <strong>{yapeDay.count}</strong> yapeo{yapeDay.count === 1 ? '' : 's'} · <strong>{formatPEN(yapeDay.totalCents)}</strong>{' '}
                <small className="muted">(cobrado con Yape en las ventas: {formatPEN(yapeRegistered)})</small>
              </p>
              <p className={yapeReconcile(yapeDay.totalCents, yapeRegistered).diffCents === 0 ? 'ok' : 'warn-text'}>{yapeReconcile(yapeDay.totalCents, yapeRegistered).text}</p>
              {yapeDay.count > 0 && (
                <table>
                  <thead>
                    <tr><th>Hora</th><th>De</th><th>Código</th><th>Monto</th></tr>
                  </thead>
                  <tbody>
                    {yapeDay.items.map((y) => (
                      <tr key={y.id}>
                        <td>{new Date(y.at).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</td>
                        <td>{y.name || '—'}</td>
                        <td>{y.code ?? '—'}</td>
                        <td>{formatPEN(y.amountCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          ) : (
            <p className="muted">{yapeError ?? 'Leyendo los yapeos…'}</p>
          )}
        </>
      )}

      <h3>Arqueo del día (sin turnos)</h3>
      <div className="card inset">
        <label className="field">
          Fondo inicial (sencillo con que abrió la caja)
          <input inputMode="decimal" placeholder="0.00" value={float} onChange={(e) => setFloat(e.target.value)} />
        </label>
        <p>Debería haber en caja: <strong>{formatPEN(expectedInDrawer)}</strong> <small className="muted">(fondo + efectivo neto{r.credit.paidByMethod.some((m) => m.method === 'efectivo') ? ' con abonos' : ''} {formatPEN(r.expectedCashCents)})</small></p>
        <label className="field">
          Contado en caja
          <input inputMode="decimal" placeholder="0.00" value={counted} onChange={(e) => setCounted(e.target.value)} />
        </label>
        {(float && floatCents == null) || (counted && countedCents == null) ? <p className="error">Monto inválido</p> : null}
        {diff != null && (
          <p className={diff === 0 ? 'ok-text' : 'error'}>
            {diff === 0 ? 'Cuadra exacto' : diff > 0 ? `Sobra ${formatPEN(diff)}` : `Falta ${formatPEN(-diff)}`}
          </p>
        )}
      </div>

      <h3>Por cajero</h3>
      {r.byCashier.length ? (
        <ul className="plain">
          {r.byCashier.map((c) => (
            <li key={c.cashier}>{c.cashier}: {c.count} ventas · {formatPEN(c.totalCents)}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">—</p>
      )}

      <p className="muted">
        Con descuento: {r.discounts.count} {r.discounts.count ? `(se descontó ${formatPEN(r.discounts.totalCents)})` : ''}
      </p>
      <p className="muted">
        Anuladas: {r.voided.count} {r.voided.count ? `(${formatPEN(r.voided.totalCents)}, no suman)` : ''}
      </p>
    </section>
  );
}
