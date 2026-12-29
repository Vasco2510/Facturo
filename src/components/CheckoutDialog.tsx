import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { keyContext, shortcutFor } from '../domain/shortcuts';
import { customerFromForm, idRequired, validateCustomer } from '../domain/customer';
import { formatPEN, parsePEN } from '../domain/money';
import { PAYMENT_METHODS, buildPayments, quickCashOptions, type PaymentDraft } from '../domain/payment';
import type { Cents, Customer, DocType, Payment, PaymentMethod } from '../domain/types';
import { repo } from '../data';
import { customerVisit, type CustomerVisit } from '../domain/customers';
import { yapeReady } from '../domain/yapeQr';
import { useSettings } from '../settings/SettingsContext';
import { useScanTarget } from '../scanner/ScannerContext';

const YapePanel = lazy(() => import('./YapePanel'));

interface Props {
  totalCents: Cents;
  onCancel: () => void;
  onConfirm: (customer: Customer | null, payments: Payment[]) => Promise<void>;
}

export function CheckoutDialog({ totalCents, onCancel, onConfirm }: Props) {
  const { settings } = useSettings();
  const [docType, setDocType] = useState<DocType>('DNI');
  const [docNumber, setDocNumber] = useState('');
  const [name, setName] = useState('');
  const [rows, setRows] = useState<Row[]>([newRow('efectivo')]);
  // Fiado (bloque 58): pide documento y nombre, y muestra lo que el cliente ya debe.
  const usesCredit = rows.some((r) => r.method === 'fiado');
  const mustId = idRequired(totalCents) || usesCredit;
  const [debt, setDebt] = useState<{ balanceCents: Cents; limitCents?: Cents } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bloque 268: un código leído durante el cobro no entra a esta venta (ni su Enter confirma el cobro): se avisa.
  useScanTarget(() => setError('Termina o cancela el cobro antes de leer otro producto.'));
  const [busy, setBusy] = useState(false);
  // Cliente conocido (bloque 85): sus compras previas, para atenderlo mejor.
  const [visit, setVisit] = useState<CustomerVisit | null>(null);

  // Autocompleta el nombre si el cliente ya compró antes.
  useEffect(() => {
    if (docType === 'NONE' || docNumber.length < 8) return;
    let alive = true;
    repo.findCustomer(docType, docNumber).then((c) => alive && c?.name && setName((n) => n || c.name!));
    return () => {
      alive = false;
    };
  }, [docType, docNumber]);

  useEffect(() => {
    const doc = docNumber.trim();
    if (docType === 'NONE' || doc.length < 8) return setVisit(null);
    let alive = true;
    repo.listSales(5000).then((sales) => alive && setVisit(customerVisit(sales, { docType, docNumber: doc })));
    return () => {
      alive = false;
    };
  }, [docType, docNumber]);

  useEffect(() => {
    if (!usesCredit || docType === 'NONE' || docNumber.trim().length < 8) return setDebt(null);
    let alive = true;
    repo.listCreditAccounts().then((all) => {
      const a = all.find((x) => x.docType === docType && x.docNumber === docNumber.trim());
      if (alive) setDebt(a ? { balanceCents: a.balanceCents, ...(a.limitCents != null ? { limitCents: a.limitCents } : {}) } : { balanceCents: 0 });
    });
    return () => {
      alive = false;
    };
  }, [usesCredit, docType, docNumber]);

  const mixed = rows.length > 1;
  const fixedSum = rows.reduce((acc, r) => acc + (r.amount ? parsePEN(r.amount) ?? 0 : 0), 0);
  const restCents = totalCents - fixedSum;
  const update = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const usedCash = rows.some((r) => r.method === 'efectivo');
  const customer: Customer | null = useMemo(() => customerFromForm(docType, docNumber, name), [docType, docNumber, name]);

  async function confirm() {
    setError(null);
    const custErr = validateCustomer(customer, totalCents);
    if (custErr) return setError(custErr);
    if (usesCredit && !name.trim()) return setError('Para fiar, escribe el nombre del cliente');
    let payments: Payment[];
    try {
      payments = buildPayments(rows.map((r) => toDraft(mixed ? r : { ...r, amount: "" })), totalCents);
    } catch (e) {
      return setError((e as Error).message);
    }
    setBusy(true);
    try {
      await onConfirm(customer, payments);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  // Enter confirma y Esc vuelve, desde cualquier campo del diálogo.
  const keys = useRef({ confirm, onCancel, busy });
  keys.current = { confirm, onCancel, busy };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = shortcutFor(keyContext(e, true));
      if (!action || keys.current.busy) return;
      e.preventDefault();
      if (action === 'close') keys.current.onCancel();
      if (action === 'confirm') void keys.current.confirm();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="dialog-backdrop" role="dialog" aria-modal="true">
      {/* En el celular (bloque 119) el cobro ocupa toda la pantalla y Confirmar queda siempre a la vista abajo. */}
      <div className="dialog dialog-full">
        <h2>Cobrar {formatPEN(totalCents)}</h2>

        <fieldset>
          <legend>Cliente {usesCredit ? '(obligatorio para fiar)' : mustId ? '(obligatorio: venta mayor a S/ 700)' : ''}</legend>
          <div className="row">
            <select aria-label="Tipo de documento" value={docType} onChange={(e) => setDocType(e.target.value as DocType)}>
              <option value="DNI">DNI</option>
              <option value="CE">Carné ext.</option>
              <option value="RUC">RUC</option>
              {!mustId && <option value="NONE">Sin documento</option>}
            </select>
            {docType !== 'NONE' && (
              <input autoFocus inputMode={docType === 'CE' ? 'text' : 'numeric'} placeholder="Número" aria-label="Número de documento" value={docNumber} onChange={(e) => setDocNumber(e.target.value)} />
            )}
          </div>
          {docType !== 'NONE' && <input aria-label="Nombre del cliente" placeholder={mustId ? 'Nombre completo' : 'Nombre (opcional)'} value={name} onChange={(e) => setName(e.target.value)} />}
          {visit && (
            <p className="muted customer-visit">
              Cliente conocido: {visit.salesCount} compra{visit.salesCount === 1 ? '' : 's'} · {formatPEN(visit.spentCents)} en total · ticket promedio{' '}
              {formatPEN(visit.avgCents)}
              {visit.lastAt ? ` · última ${new Date(visit.lastAt).toLocaleDateString('es-PE')}` : ''}
              {visit.favorites.length > 0 && <><br />Suele llevar: {visit.favorites.map((f) => f.name).join(', ')}</>}
            </p>
          )}
          {usesCredit && debt && (
            <p className="muted">
              {debt.balanceCents > 0 ? `Ya debe ${formatPEN(debt.balanceCents)}` : 'No debe nada'}
              {debt.limitCents != null ? ` · tope ${formatPEN(debt.limitCents)}` : ''}
            </p>
          )}
        </fieldset>

        <fieldset>
          <legend>Medio de pago</legend>
          {rows.map((row, i) => {
            const amountCents = mixed ? (row.amount ? parsePEN(row.amount) : null) : totalCents;
            const open = mixed && !row.amount;
            const due = open ? Math.max(restCents, 0) : amountCents;
            const receivedCents = row.received ? parsePEN(row.received) : null;
            const change = row.method === 'efectivo' && receivedCents != null && due != null ? receivedCents - due : null;
            const needsRef = PAYMENT_METHODS.find((m) => m.id === row.method)!.needsReference;
            return (
              <div key={row.key} className={mixed ? 'pay-row inset' : 'pay-row'}>
                <div className="methods">
                  {PAYMENT_METHODS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={m.id === row.method ? 'selected' : ''}
                      disabled={m.id === 'efectivo' && usedCash && row.method !== 'efectivo'}
                      onClick={() => update(i, { method: m.id })}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                {mixed && (
                  <div className="row">
                    <input inputMode="decimal" aria-label="Monto de este medio" placeholder={`Resto: ${formatPEN(Math.max(restCents, 0))}`} value={row.amount} onChange={(e) => update(i, { amount: e.target.value })} />
                    <button type="button" aria-label="Quitar este medio" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>✕</button>
                  </div>
                )}
                {row.method === 'efectivo' ? (
                  <>
                    <input inputMode="decimal" aria-label="Efectivo recibido" placeholder={`Recibido (vacío = exacto ${due != null ? formatPEN(due) : ''})`} value={row.received} onChange={(e) => update(i, { received: e.target.value })} />
                    {due != null && due > 0 && (
                      <div className="quick">
                        {quickCashOptions(due).map((c) => (
                          <button key={c} type="button" onClick={() => update(i, { received: (c / 100).toFixed(2) })}>
                            {formatPEN(c)}
                          </button>
                        ))}
                      </div>
                    )}
                    {change != null && change >= 0 && <p className="change">Vuelto: {formatPEN(change)}</p>}
                  </>
                ) : (
                  <>
                  {row.method === 'yape' && !yapeReady(settings.yape) && <small className="muted">Para mostrar tu QR de Yape aquí, súbelo en Equipo › Configuración.</small>}
                  {row.method === 'yape' && yapeReady(settings.yape) && due != null && due > 0 && (
                    <Suspense fallback={<p className="muted">Cargando el QR de Yape…</p>}>
                      <YapePanel yape={settings.yape} amountText={formatPEN(due)} amountCents={due} onMatch={(_, reference) => setRows((rs) => rs.map((x) => (x.key === row.key && !x.reference ? { ...x, reference } : x)))} />
                    </Suspense>
                  )}
                  <input aria-label="Número de operación" placeholder={needsRef ? 'N° de operación (recomendado)' : 'Referencia (opcional)'} value={row.reference} onChange={(e) => update(i, { reference: e.target.value })} />
                  </>
                )}
              </div>
            );
          })}
          <div className="row">
            <button type="button" onClick={() => setRows((rs) => [...rs, newRow(usedCash ? 'yape' : 'efectivo')])}>+ Agregar otro medio</button>
            {mixed && <span className={restCents === 0 ? 'ok-text' : 'muted'}>{restCents > 0 ? `Falta asignar ${formatPEN(restCents)}` : restCents < 0 ? `Sobra ${formatPEN(-restCents)}` : 'Montos completos'}</span>}
          </div>
        </fieldset>

        {error && <p className="error">{error}</p>}
        <div className="row end dialog-actions">
          <button type="button" onClick={onCancel} disabled={busy}>
            Volver
          </button>
          <button type="button" className="primary" onClick={confirm} disabled={busy}>
            {busy ? 'Registrando…' : 'Confirmar venta'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface Row {
  key: number;
  method: PaymentMethod;
  amount: string; // vacío = resto (solo con varios medios)
  received: string;
  reference: string;
}

let rowKey = 0;
function newRow(method: PaymentMethod): Row {
  return { key: ++rowKey, method, amount: '', received: '', reference: '' };
}

function toDraft(r: Row): PaymentDraft {
  const bad = (v: string) => {
    throw new Error(`Monto inválido: ${v}`);
  };
  const amountCents = r.amount ? parsePEN(r.amount) ?? bad(r.amount) : null;
  const receivedCents = r.received ? parsePEN(r.received) ?? bad(r.received) : null;
  return { method: r.method, amountCents, receivedCents, reference: r.reference };
}
