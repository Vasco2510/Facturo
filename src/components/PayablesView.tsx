import { ScrollRegion } from './ScrollRegion';
import { useEffect, useState } from 'react';
import { repo } from '../data';
import { localDayKey } from '../domain/closing';
import { formatPEN, parsePEN } from '../domain/money';
import {
  PAYABLE_STATUS_LABELS,
  SUPPLIER_PAY_METHODS,
  payableDocs,
  payablesSummary,
  supplierBalances,
  supplierPayMethodLabel,
  type PayableDoc,
  type SupplierPayMethod,
  type SupplierPayment,
} from '../domain/payables';
import { purchaseDocReference, type PurchaseDoc } from '../domain/purchaseDocs';
import { useCan } from '../session/SessionContext';
import { Ico } from './Ico';

const dayText = (d?: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—');
const when = (iso: string) => new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });

/**
 * Cuentas › Por pagar (bloque 127): los comprobantes a crédito ya aplicados, lo que se debe a cada proveedor, los
 * vencidos y por vencer, y los pagos parciales con su medio. En efectivo el dinero sale de la caja del turno abierto.
 * La lógica está en domain/payables.ts.
 */
export function PayablesView({ user }: { user: string }) {
  const can = useCan();
  const canPay = can('registrar_compras') || can('registrar_finanzas');
  const [docs, setDocs] = useState<PurchaseDoc[]>([]);
  const [payments, setPayments] = useState<SupplierPayment[]>([]);
  const [showPaid, setShowPaid] = useState(false);
  const [paying, setPaying] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const today = localDayKey(new Date().toISOString());

  const reload = () => {
    repo.listPurchaseDocs().then(setDocs);
    repo.listSupplierPayments().then(setPayments);
  };
  useEffect(reload, []);

  const summary = payablesSummary(docs, payments, today);
  const suppliers = supplierBalances(docs, payments, today);
  const list = payableDocs(docs, payments, today, { includePaid: showPaid });

  return (
    <section className="card">
      <h2>Cuentas por pagar</h2>
      <p className="muted">
        Las facturas y boletas a crédito, desde que las aplicas en Comprobantes. Registra cada pago (puede ser en partes); si pagas en
        efectivo, sale de la caja del turno abierto.
      </p>
      <div className="stats">
        <div className="card"><span className="muted">Por pagar</span><strong>{formatPEN(summary.balanceCents)}</strong></div>
        <div className="card"><span className="muted">Vencido</span><strong className={summary.overdue.count ? 'error' : undefined}>{formatPEN(summary.overdue.cents)}</strong><small className="muted">{summary.overdue.count} comprobante{summary.overdue.count === 1 ? '' : 's'}</small></div>
        <div className="card"><span className="muted">Vence en 7 días</span><strong>{formatPEN(summary.dueSoon.cents)}</strong><small className="muted">{summary.dueSoon.count} comprobante{summary.dueSoon.count === 1 ? '' : 's'}</small></div>
      </div>
      {summary.alerts.length > 0 && (
        <ul className="warn-text" aria-label="Avisos de vencimiento">
          {summary.alerts.map((a) => <li key={a.docId} className={a.level === 'vencido' ? 'error' : undefined}><Ico name="alerta" /> {a.message}</li>)}
        </ul>
      )}
      {message && <p className="ok" role="status">{message}</p>}

      <h3>Saldo por proveedor</h3>
      {suppliers.length === 0 ? (
        <p className="muted">No le debes nada a ningún proveedor.</p>
      ) : (
        <ScrollRegion label="Saldo por proveedor">
          <table>
            <thead><tr><th>Proveedor</th><th>RUC</th><th className="num">Comprobantes</th><th className="num">Saldo</th><th className="num">Vencido</th><th>Próximo vencimiento</th></tr></thead>
            <tbody>
              {suppliers.map((s) => (
                <tr key={s.key}>
                  <td>{s.name}</td>
                  <td>{s.ruc || '—'}</td>
                  <td className="num">{s.docCount}</td>
                  <td className="num">{formatPEN(s.balanceCents)}</td>
                  <td className={`num${s.overdueCents ? ' error' : ''}`}>{s.overdueCents ? formatPEN(s.overdueCents) : '—'}</td>
                  <td>{dayText(s.nextDueOn)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}

      <div className="row wrap">
        <h3>Comprobantes a crédito</h3>
        <label className="check"><input type="checkbox" checked={showPaid} onChange={(e) => setShowPaid(e.target.checked)} /> Mostrar también los pagados</label>
      </div>
      {list.length === 0 ? (
        <p className="muted">{showPaid ? 'Todavía no hay comprobantes a crédito aplicados.' : 'No hay comprobantes con saldo pendiente.'}</p>
      ) : (
        <ScrollRegion label="Comprobantes por pagar">
          <table>
            <thead><tr><th>Comprobante</th><th>Proveedor</th><th>Vence</th><th>Estado</th><th className="num">Total</th><th className="num">Pagado</th><th className="num">Saldo</th><th></th></tr></thead>
            <tbody>
              {list.map((p) => (
                <PayableRow
                  key={p.doc.id}
                  p={p}
                  canPay={canPay}
                  open={paying === p.doc.id}
                  onToggle={() => { setMessage(null); setPaying(paying === p.doc.id ? null : p.doc.id); }}
                  user={user}
                  onPaid={(text) => { setPaying(null); setMessage(text); reload(); }}
                />
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}
    </section>
  );
}

function PayableRow({ p, canPay, open, onToggle, user, onPaid }: { p: PayableDoc; canPay: boolean; open: boolean; onToggle: () => void; user: string; onPaid: (text: string) => void }) {
  const late = p.status === 'vencido';
  return (
    <>
      <tr>
        <td>{purchaseDocReference(p.doc)}</td>
        <td>{p.doc.supplierName || '—'}</td>
        <td>{dayText(p.doc.dueOn)}</td>
        <td className={late ? 'error' : undefined}>
          {PAYABLE_STATUS_LABELS[p.status]}
          {p.daysLeft != null && p.status !== 'pagado' && <small className="muted"> ({p.daysLeft < 0 ? `hace ${-p.daysLeft} d` : p.daysLeft === 0 ? 'hoy' : `en ${p.daysLeft} d`})</small>}
        </td>
        <td className="num">{formatPEN(p.doc.totalCents)}</td>
        <td className="num">{formatPEN(p.paidCents)}</td>
        <td className="num"><strong>{formatPEN(p.balanceCents)}</strong></td>
        <td>
          {(canPay && p.balanceCents > 0) || p.payments.length ? (
            <button type="button" aria-expanded={open} onClick={onToggle}>{canPay && p.balanceCents > 0 ? 'Pagar' : 'Pagos'}</button>
          ) : null}
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={8}>
            {p.payments.length > 0 && (
              <ul className="muted">
                {p.payments.map((x) => (
                  <li key={x.id}>{when(x.at)} · {formatPEN(x.amountCents)} · {supplierPayMethodLabel(x.method)}{x.reference ? ` ${x.reference}` : ''}{x.note ? ` · ${x.note}` : ''} · {x.user}</li>
                ))}
              </ul>
            )}
            {canPay && p.balanceCents > 0 && <SupplierPaymentForm p={p} user={user} onPaid={onPaid} />}
          </td>
        </tr>
      )}
    </>
  );
}

/** Formulario del pago: monto (empieza con el saldo), medio, referencia y nota. */
export function SupplierPaymentForm({ p, user, onPaid }: { p: PayableDoc; user: string; onPaid: (text: string) => void }) {
  const [amount, setAmount] = useState((p.balanceCents / 100).toFixed(2));
  const [method, setMethod] = useState<SupplierPayMethod>('transferencia');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    const cents = parsePEN(amount);
    if (cents == null || cents <= 0) {
      setError('Escribe el monto a pagar');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await repo.registerSupplierPayment({ docId: p.doc.id, amountCents: cents, method, reference, note, user });
      const left = p.balanceCents - cents;
      onPaid(`Pago de ${formatPEN(cents)} registrado. ${left > 0 ? `Queda ${formatPEN(left)}.` : 'El comprobante quedó pagado.'}${method === 'efectivo' ? ' Salió de la caja del turno.' : ''}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="row wrap" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label className="field">Monto
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <label className="field">Medio
        <select value={method} onChange={(e) => setMethod(e.target.value as SupplierPayMethod)}>
          {SUPPLIER_PAY_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </label>
      {method !== 'efectivo' && (
        <label className="field">N° de operación
          <input value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} />
        </label>
      )}
      <label className="field grow">Nota
        <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
      </label>
      <button type="submit" className="primary" disabled={busy}>Registrar pago</button>
      {method === 'efectivo' && <small className="muted">En efectivo sale de la caja: necesita un turno abierto con dinero suficiente.</small>}
      {error && <p className="error">{error}</p>}
    </form>
  );
}
