import { ScrollRegion } from './ScrollRegion';
import { useEffect, useMemo, useState } from 'react';
import { repo } from '../data';
import type { CashMove } from '../domain/cashMoves';
import { localDayKey } from '../domain/closing';
import { changeText } from '../domain/compare';
import type { CreditPayment } from '../domain/credit';
import { dayMovement, lastWeekLabel, type DayComparisonRow } from '../domain/dayMovement';
import { formatPEN } from '../domain/money';
import { paymentLabel } from '../domain/payment';
import type { PurchaseDoc } from '../domain/purchaseDocs';
import type { Product, Sale, StockMovement } from '../domain/types';

const value = (r: DayComparisonRow, n: number) => (r.money ? formatPEN(n) : String(n));
const pctClass = (r: DayComparisonRow, pct: number | null) => {
  if (pct == null || pct === 0) return 'muted';
  // Más compras o gastos no es «bueno»: solo se colorean las ventas y los cobros.
  if (r.key === 'compras' || r.key === 'gastos' || r.key === 'fiado') return '';
  return pct > 0 ? 'ok-text' : 'error';
};

/**
 * Cuentas › Movimiento del día (bloque 122): el inicio de Cuentas. Ventas, cobros por medio, fiado y abonos,
 * entradas y salidas de efectivo, compras y gastos del día, contra ayer y el mismo día de la semana pasada.
 * Las cuentas salen de `dayMovement` (domain/dayMovement.ts): las compras incluyen los comprobantes aplicados
 * (bloque 125); ahí está anotado dónde entrarán los gastos de Finanzas (130–137).
 */
export function DayMovementView() {
  const [day, setDay] = useState(() => localDayKey(new Date().toISOString()));
  const [sales, setSales] = useState<Sale[]>([]);
  const [creditPayments, setCreditPayments] = useState<CreditPayment[]>([]);
  const [cashMoves, setCashMoves] = useState<CashMove[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [purchaseDocs, setPurchaseDocs] = useState<PurchaseDoc[]>([]);

  useEffect(() => {
    repo.listSales(100000).then(setSales);
    repo.listCreditPayments().then(setCreditPayments);
    repo.listCashMoves().then(setCashMoves);
    repo.listMovements(undefined, 100000).then(setMovements);
    repo.listProducts().then(setProducts);
    repo.listPurchaseDocs().then(setPurchaseDocs);
  }, []);

  const r = useMemo(() => dayMovement({ sales, creditPayments, cashMoves, movements, products, purchaseDocs }, day), [sales, creditPayments, cashMoves, movements, products, purchaseDocs, day]);
  const t = r.today;

  return (
    <section className="day-movement">
      <div className="row">
        <h2>Movimiento del día</h2>
        <input type="date" aria-label="Día" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
      </div>

      <div className="stats">
        <div className="card"><small>Ventas</small><strong>{t.salesCount}</strong></div>
        <div className="card"><small>Vendido neto</small><strong>{formatPEN(t.netCents)}</strong>{t.refundsCents > 0 && <small className="muted">devuelto {formatPEN(t.refundsCents)}</small>}</div>
        <div className="card"><small>Cobrado</small><strong>{formatPEN(t.collectedCents)}</strong></div>
        <div className="card"><small>Fiado</small><strong>{formatPEN(t.credit.soldCents)}</strong><small className="muted">abonos {formatPEN(t.credit.paidCents)}</small></div>
        <div className="card"><small>Compras</small><strong>{formatPEN(t.purchases.costCents)}</strong><small className="muted">{t.purchases.count} compra(s)</small></div>
        <div className="card"><small>Gastos</small><strong>{formatPEN(t.expenses.cents)}</strong></div>
      </div>

      <h3>Contra ayer y {lastWeekLabel(day)}</h3>
      {/* Bloque 210: en el celular la tabla se desliza; el contenedor se puede enfocar para hacerlo con el teclado. */}
      <ScrollRegion label={`Contra ayer y ${lastWeekLabel(day)}`}>
      <table>
        <thead>
          <tr><th></th><th>Hoy</th><th>Ayer</th><th>Cambio</th><th>{lastWeekLabel(day)}</th><th>Cambio</th></tr>
        </thead>
        <tbody>
          {r.comparison.map((row) => (
            <tr key={row.key}>
              <td>{row.label}</td>
              <td><strong>{value(row, row.current)}</strong></td>
              <td>{value(row, row.yesterday)}</td>
              <td className={pctClass(row, row.vsYesterdayPct)}>{changeText(row.vsYesterdayPct)}</td>
              <td>{value(row, row.lastWeek)}</td>
              <td className={pctClass(row, row.vsLastWeekPct)}>{changeText(row.vsLastWeekPct)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </ScrollRegion>

      <h3>Cobros por medio</h3>
      {t.collected.length ? (
        <table>
          <thead>
            <tr><th>Medio</th><th>Ventas</th><th>Abonos de fiado</th><th>Total</th></tr>
          </thead>
          <tbody>
            {t.collected.map((m) => (
              <tr key={m.method}>
                <td>{paymentLabel(m.method)}</td>
                <td>{formatPEN(m.salesCents)}</td>
                <td>{m.creditPaidCents ? formatPEN(m.creditPaidCents) : '—'}</td>
                <td><strong>{formatPEN(m.totalCents)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">No hubo cobros este día.</p>
      )}

      <h3>Efectivo que no es venta</h3>
      <p>
        Entró {formatPEN(t.cash.inCents)} · Salió {formatPEN(t.cash.outCents)}
        <small className="muted"> ({t.cash.count} movimiento(s); los retiros del dueño no cuentan como gasto)</small>
      </p>

      <h3>Gastos</h3>
      {t.expenses.byReason.length ? (
        <ul>
          {t.expenses.byReason.map((g) => (
            <li key={g.reason}>{g.reason}: <strong>{formatPEN(g.cents)}</strong>{g.count > 1 ? <small className="muted"> ({g.count} veces)</small> : null}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">No hubo gastos este día.</p>
      )}
      <p className="muted">
        Las compras son los comprobantes aplicados ese día (por su total con IGV) y las recepciones de mercadería sin
        comprobante (al costo actual); los gastos, las salidas de efectivo de la caja. Pronto se sumarán los pagos de Finanzas.
        {t.purchases.withoutCost > 0 && ` ${t.purchases.withoutCost} producto(s) recibido(s) sin costo no suman.`}
      </p>
      {t.voided.count > 0 && <p className="muted">Anuladas: {t.voided.count} ({formatPEN(t.voided.totalCents)}), no suman.</p>}
    </section>
  );
}
