import { productLabel, labelOrId } from '../domain/productProfile';
import { useCallback, useEffect, useState } from 'react';
import { formatPEN } from '../domain/money';
import { PAYMENT_METHODS, paymentLabel } from '../domain/payment';
import { planReturn, refundedCents, returnableQty, saleDiscountCents } from '../domain/returns';
import { discountLabel } from '../domain/discount';
import { useAuthorizer } from './Authorizer';
import { canBeAuthorized } from '../domain/authorize';
import { can } from '../domain/permissions';
import { useSession } from '../session/SessionContext';
import type { PaymentMethod, Product, Sale, StockMovement } from '../domain/types';
import { repo } from '../data';
import { ExportPanel } from './ExportPanel';
import { printTicket } from '../print/printTicket';
import { useSettings } from '../settings/SettingsContext';
import { SEARCH_LIMIT, searchKind, searchSales } from '../domain/saleSearch';
import { salesListToCsv } from '../domain/csv';
import { localDayKey } from '../domain/closing';
import { downloadText } from '../export/download';
import { Ico } from './Ico';

const TYPE_LABEL: Record<StockMovement['type'], string> = { sale: 'Venta', purchase: 'Ingreso', adjustment: 'Ajuste', return: 'Devolución', void: 'Anulación' };

const when = (iso: string) => new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });

export function HistoryView() {
  const [tab, setTab] = useState<'sales' | 'kardex'>('sales');
  const [sales, setSales] = useState<Sale[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [productId, setProductId] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const { settings } = useSettings();
  // Permisos (bloque 109): exportar pide «ver reportes»; anular y devolver, alguien que lo autorice.
  // Sin sesión (pruebas) se puede todo, como antes del login.
  const { user: me, users } = useSession();
  const mayExport = !me || can(me, 'ver_reportes');
  const mayVoid = !me || canBeAuthorized(users, 'anular_devolver', me);
  // Buscar ventas (bloque 95): se leen todas solo cuando se escribe algo.
  const [query, setQuery] = useState('');
  const [all, setAll] = useState<Sale[] | null>(null);
  const searching = searchKind(query) != null;
  useEffect(() => {
    if (searching && !all) void repo.listSales(1_000_000).then(setAll);
  }, [searching, all]);

  const reload = useCallback(() => {
    setAll(null);
    repo.listSales(100).then(setSales);
    repo.listProducts().then(setProducts);
    repo.listMovements(productId || undefined).then(setMovements);
  }, [productId]);
  useEffect(reload, [reload]);

  const today = new Date().toDateString();
  const todaySales = sales.filter((s) => s.status === 'completed' && new Date(s.createdAt).toDateString() === today);
  const todayTotal = todaySales.reduce((a, s) => a + s.totalCents, 0);
  const shown = searching ? (all ? searchSales(all, query) : []) : sales;
  const name = (id: string) => labelOrId(products.find((p) => p.id === id), id);

  return (
    <section>
      <div className="tabs small">
        <button className={tab === 'sales' ? 'selected' : ''} onClick={() => setTab('sales')}>Ventas</button>
        <button className={tab === 'kardex' ? 'selected' : ''} onClick={() => setTab('kardex')}>Movimientos (kardex)</button>
      </div>
      {mayExport && <ExportPanel />}

      {tab === 'sales' ? (
        <>
          <p>
            Hoy: <strong>{todaySales.length}</strong> ventas por <strong>{formatPEN(todayTotal)}</strong>
          </p>
          <input
            type="search"
            className="sale-search"
            placeholder="Buscar: #ticket, DNI/RUC, cliente, producto o monto"
            aria-label="Buscar ventas"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {searching && all && (
            <div className="row wrap">
              <p className="muted">
                {shown.length === 0 ? 'Ninguna venta coincide.' : `${shown.length}${shown.length === SEARCH_LIMIT ? '+' : ''} venta${shown.length === 1 ? '' : 's'} encontrada${shown.length === 1 ? '' : 's'}.`}
              </p>
              {shown.length > 0 && mayExport && (
                <button type="button" onClick={() => downloadText(`ventas-busqueda-${localDayKey(new Date().toISOString())}.csv`, salesListToCsv(shown))}>
                  <Ico name="descargar" /> Exportar lo encontrado (CSV)
                </button>
              )}
            </div>
          )}
          <ul className="sales">
            {shown.map((s) => (
              <li key={s.id} className={s.status === 'voided' ? 'voided' : ''} onClick={() => setOpen(open === s.id ? null : s.id)}>
                <div className="row">
                  <span>
                    #{s.number} · {when(s.createdAt)} · {s.cashier}
                    {s.mergedFrom && <small className="muted"> (unida; era #{s.mergedFrom.number})</small>}
                    {s.status === 'voided' && <span className="badge err"> ANULADA</span>}
                  </span>
                  <strong>{formatPEN(s.totalCents)}</strong>
                </div>
                {refundedCents(s) > 0 && s.status === 'completed' && <small className="warn-text">Devuelto {formatPEN(refundedCents(s))}</small>}
                {saleDiscountCents(s) > 0 && <small className="muted">Descuento {formatPEN(saleDiscountCents(s))}</small>}
                <small className="muted">
                  {s.payments.map((p) => paymentLabel(p.method)).join(' + ')}
                  {s.customer ? ` · ${s.customer.docType} ${s.customer.docNumber}${s.customer.name ? ' ' + s.customer.name : ''}` : ' · Sin documento'}
                </small>
                {open === s.id && (
                  <table>
                    <tbody>
                      {s.lines.map((l) => (
                        <tr key={l.productId}>
                          <td>
                            {l.quantity} × {l.name}
                            {l.discount && <small className="muted"> · desc. {discountLabel(l.discount)} ({l.discount.reason}, {l.discount.user})</small>}
                          </td>
                          <td>{formatPEN(l.lineTotalCents - (l.discount?.cents ?? 0))}</td>
                        </tr>
                      ))}
                      {s.discount && (
                        <tr>
                          <td>Desc. a la venta {discountLabel(s.discount)} ({s.discount.reason}, {s.discount.user})</td>
                          <td>−{formatPEN(s.discount.cents)}</td>
                        </tr>
                      )}
                      <tr>
                        <td>IGV incluido</td>
                        <td>{formatPEN(s.taxCents)}</td>
                      </tr>
                    </tbody>
                  </table>
                )}
                {open === s.id && s.voided && (
                  <p className="muted">Anulada por {s.voided.user} el {when(s.voided.at)}: {s.voided.reason}</p>
                )}
                {open === s.id && (s.returns ?? []).map((r) => (
                  <p key={r.id} className="muted">
                    Devolución {when(r.at)} · {r.lines.map((l) => `${l.quantity} × ${l.name}`).join(', ')} · reembolso {formatPEN(r.refundCents)} ({paymentLabel(r.refundMethod)}) · {r.user}: {r.reason}
                  </p>
                ))}
                {open === s.id && (
                  <div className="row end" onClick={(e) => e.stopPropagation()}>
                    <button type="button" onClick={() => printTicket(s, settings)}><Ico name="imprimir" /> Reimprimir ticket</button>
                  </div>
                )}
                {open === s.id && s.status === 'completed' && mayVoid && (
                  <div className="row end wrap" onClick={(e) => e.stopPropagation()}>
                    <ReturnPanel sale={s} onDone={reload} />
                    <VoidPanel sale={s} onDone={reload} />
                  </div>
                )}
              </li>
            ))}
            {!searching && sales.length === 0 && <li className="muted">Aún no hay ventas.</li>}
          </ul>
        </>
      ) : (
        <>
          <select value={productId} onChange={(e) => setProductId(e.target.value)}>
            <option value="">Todos los productos</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>{productLabel(p)}</option>
            ))}
          </select>
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Producto</th>
                <th>Tipo</th>
                <th>Cant.</th>
                <th>Saldo</th>
              </tr>
            </thead>
            <tbody>
              {movements.map((m) => (
                <tr key={m.id} className={m.stockAfter < 0 ? 'warn' : ''} title={[m.user, m.note].filter(Boolean).join(' · ')}>
                  <td>{when(m.createdAt)}</td>
                  <td>{name(m.productId)}</td>
                  <td>{TYPE_LABEL[m.type]}</td>
                  <td>{m.quantity > 0 ? '+' : ''}{m.quantity}</td>
                  <td>{m.stockAfter}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

/** Anular exige motivo y que lo autorice alguien con «Anular y devolver»: deshace la venta y devuelve el stock. */
function VoidPanel({ sale, onDone }: { sale: Sale; onDone: () => void }) {
  const [show, setShow] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const authorizer = useAuthorizer('anular');

  if (!show) return <button type="button" className="danger" onClick={() => setShow(true)}>Anular venta</button>;

  async function submit() {
    setError(null);
    if (reason.trim().length < 3) return setError('Escribe el motivo de la anulación');
    setBusy(true);
    try {
      const auth = await authorizer.check();
      if (!confirm(`¿Anular la venta #${sale.number} por ${formatPEN(sale.totalCents)}? El stock vuelve al inventario.`)) return;
      await repo.voidSale(sale.id, reason, auth.by);
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card inset" onClick={(e) => e.stopPropagation()}>
      <label className="field">
        Motivo (obligatorio)
        <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Ej.: cobro duplicado" />
      </label>
      {authorizer.fields}
      {error && <p className="error">{error}</p>}
      <div className="row end">
        <button type="button" onClick={() => setShow(false)} disabled={busy}>Cancelar</button>
        <button type="button" className="danger" onClick={submit} disabled={busy}>{busy ? 'Anulando…' : 'Confirmar anulación'}</button>
      </div>
    </div>
  );
}

/** Devolver algunas unidades: motivo, medio de reembolso y la autorización de alguien con «Anular y devolver». */
function ReturnPanel({ sale, onDone }: { sale: Sale; onDone: () => void }) {
  const [show, setShow] = useState(false);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState<PaymentMethod>(sale.payments[0]?.method ?? 'efectivo');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const left = returnableQty(sale);
  const canReturn = [...left.values()].some((n) => n > 0);
  const authorizer = useAuthorizer('devolver');

  if (!show) return <button type="button" disabled={!canReturn} onClick={() => setShow(true)}>Devolver productos</button>;

  const wanted = sale.lines.map((l) => ({ productId: l.productId, quantity: Number(qty[l.productId] || 0) }));
  const plan = planReturn(sale, wanted);

  async function submit() {
    setError(null);
    if ('error' in plan) return setError(plan.error);
    if (reason.trim().length < 3) return setError('Escribe el motivo de la devolución');
    setBusy(true);
    try {
      const auth = await authorizer.check();
      await repo.returnItems({ saleId: sale.id, lines: wanted, reason, refundMethod: method, user: auth.by });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card inset grow">
      <table>
        <tbody>
          {sale.lines.map((l) => (
            <tr key={l.productId}>
              <td>{l.name}</td>
              <td>
                <input
                  className="ret-qty"
                  type="number"
                  min={0}
                  max={left.get(l.productId) ?? 0}
                  aria-label={`Unidades a devolver de ${l.name}`}
                  value={qty[l.productId] ?? ''}
                  placeholder="0"
                  onChange={(e) => setQty({ ...qty, [l.productId]: e.target.value })}
                />
                <small className="muted"> de {left.get(l.productId) ?? 0}</small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>Reembolso: <strong>{'error' in plan ? formatPEN(0) : formatPEN(plan.refundCents)}</strong></p>
      <label className="field">
        Reembolsar por
        <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
          {PAYMENT_METHODS.map((m) => (
            <option key={m.id} value={m.id}>{m.label}</option>
          ))}
        </select>
      </label>
      <label className="field">
        Motivo (obligatorio)
        <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Ej.: producto vencido" />
      </label>
      {authorizer.fields}
      {error && <p className="error">{error}</p>}
      <div className="row end">
        <button type="button" onClick={() => setShow(false)} disabled={busy}>Cancelar</button>
        <button type="button" className="primary" onClick={submit} disabled={busy}>{busy ? 'Registrando…' : 'Registrar devolución'}</button>
      </div>
    </div>
  );
}
