import { productLabel } from '../../domain/productProfile';
import { useState } from 'react';
import { comboSummary } from '../../domain/combos';
import type { ProductsAccess } from '../../domain/access';
import { MARGIN_ALERT_LABEL, priceForMargin, type MarginRow } from '../../domain/margin';
import { formatPEN } from '../../domain/money';
import { cardAlerts, planQuickEdit, quickEditDraft, quickEditFields, canQuickEdit, type QuickEditDraft, type QuickEditPlan } from '../../domain/showcase';
import type { PriceChange, Product } from '../../domain/types';
import { tiersSummary } from '../../domain/wholesale';
import { auditLines } from '../../domain/productAudit';
import { Ico } from '../Ico';
import { MoreOptions } from '../MoreOptions';

const when = (iso: string) => new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });

/**
 * Tarjeta de la Vitrina (bloque 113): foto, nombre, precio, stock y avisos, con sus acciones y la edición rápida
 * de nombre, precio (queda en el historial) y stock (lo contado, con motivo: un movimiento de ajuste).
 */
export function ProductCard(props: {
  access: ProductsAccess;
  p: Product;
  products: Product[];
  photo?: string | null;
  lowMargin?: MarginRow;
  minMarginPct: number | null;
  history: PriceChange[] | null;
  /** Guarda la edición rápida; devuelve un error para mostrar o null si salió bien. */
  onQuickSave: (p: Product, draft: QuickEditDraft) => Promise<string | null>;
  onEdit: () => void;
  onHistory: () => void;
  onToggle: () => void;
  onReceive: () => void;
  onAdjust: () => void;
}) {
  const { p, history, access } = props;
  const [draft, setDraft] = useState<QuickEditDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const margin = p.costCents != null && p.priceCents > 0 ? Math.round(((p.priceCents - p.costCents) / p.priceCents) * 100) : null;
  const alerts = cardAlerts(p, props.lowMargin ? MARGIN_ALERT_LABEL[props.lowMargin.alert] : undefined);
  const fields = quickEditFields(p, access);
  const isCombo = !!p.combo?.length;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const plan: QuickEditPlan | { error: string } = planQuickEdit(p, draft, access);
    if ('error' in plan) return setError(plan.error);
    setBusy(true);
    const problem = await props.onQuickSave(p, draft);
    setBusy(false);
    if (problem) return setError(problem);
    setDraft(null);
    setError(null);
  }

  const stockChanged = !!draft && draft.stock.trim() !== '' && draft.stock.trim() !== String(p.stock);

  return (
    <article className={['product-card', p.active ? '' : 'inactive', alerts.some((a) => a.kind === 'negativo') ? 'warn' : ''].join(' ')}>
      <div className="product-card-photo">
        {props.photo ? <img src={props.photo} alt={`Foto de ${productLabel(p)}`} loading="lazy" /> : <span aria-hidden="true"><Ico name="paquete" /></span>}
      </div>
      {draft ? (
        <form className="quick-edit" onSubmit={save}>
          <input aria-label="Nombre" value={draft.name} disabled={!fields.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <label>
            <small>Precio con IGV (S/)</small>
            <input
              inputMode="decimal"
              aria-label="Precio con IGV"
              value={draft.price}
              disabled={!fields.price}
              title={fields.price ? 'El cambio queda en el historial de precios' : 'No tienes permiso para cambiar precios'}
              onChange={(e) => setDraft({ ...draft, price: e.target.value })}
            />
          </label>
          {!isCombo && (
            <label>
              <small>Stock que hay{p.unit === 'kg' ? ' (kg)' : ''}</small>
              <input
                inputMode="decimal"
                aria-label="Stock que hay"
                value={draft.stock}
                disabled={!fields.stock}
                title={fields.stock ? 'Se guarda como un ajuste en el kardex' : 'No tienes permiso para ajustar stock'}
                onChange={(e) => setDraft({ ...draft, stock: e.target.value })}
              />
            </label>
          )}
          {stockChanged && (
            <input aria-label="Motivo del ajuste" placeholder="Motivo del ajuste (conteo, merma, vencido…)" value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} />
          )}
          {error && <p className="error">{error}</p>}
          <div className="row end">
            <button type="button" onClick={() => { setDraft(null); setError(null); }}>Cancelar</button>
            <button className="primary" type="submit" disabled={busy}>Guardar</button>
          </div>
        </form>
      ) : (
        <div className="product-card-body">
          <strong className="product-card-name">{productLabel(p)}</strong>
          <small className="muted">
            {p.barcode}
            {p.altBarcodes?.length ? ` (+ ${p.altBarcodes.join(', ')})` : ''}
            {p.category ? ` · ${p.category}` : ''}
            {p.unit === 'kg' ? ` · por kg${p.plu ? ' · PLU ' + p.plu : ''}` : ''}
            {p.wholesale?.length ? ` · por mayor ${tiersSummary(p.wholesale, p.unit)}` : ''}
            {isCombo ? ` · combo: ${comboSummary(p.combo!, props.products)}` : ''}
          </small>
          <div className="row product-card-figures">
            <span className="product-card-price">{formatPEN(p.priceCents)}{p.unit === 'kg' ? ' /kg' : ''}</span>
            <span>
              {isCombo ? <small className="muted">alcanza con sus partes</small> : <>Stock: <strong>{p.stock}{p.unit === 'kg' ? ' kg' : ''}</strong></>}
              {p.minStock > 0 && <small className="muted"> (mín. {p.minStock})</small>}
            </span>
          </div>
          {margin != null && <small className="muted">margen {margin}%</small>}
          {(alerts.length > 0) && (
            <div className="product-card-alerts">
              {alerts.map((a) => (
                <small key={a.kind} className={`badge ${a.kind === 'inactivo' ? '' : 'warn'}`}>{a.text}</small>
              ))}
            </div>
          )}
          {props.lowMargin && props.minMarginPct != null && (
            <small className="muted">para {props.minMarginPct}%: {formatPEN(priceForMargin(props.lowMargin.costCents, props.minMarginPct))}</small>
          )}
        </div>
      )}
      {!draft && (
        <div className="actions">
          {canQuickEdit(p, access) && (
            <button type="button" className="primary" onClick={() => { setDraft(quickEditDraft(p)); setError(null); }}>
              Edición rápida
            </button>
          )}
          {access.edit && <button type="button" onClick={props.onEdit}>Ficha</button>}
          {/* Bloque 207: dos acciones a la vista; el resto en «Más» (una sola tarjeta no lleva 6 botones). */}
          <MoreOptions label="Más" className="card-more">
            <button type="button" onClick={props.onHistory} aria-label="Historial: quién lo registró y cambios de precio">Historial</button>
            {access.receive && p.active && !isCombo && <button type="button" onClick={props.onReceive}>+ Ingreso</button>}
            {access.stock && p.active && !isCombo && <button type="button" onClick={props.onAdjust}>Ajuste</button>}
            {access.edit && <button type="button" onClick={props.onToggle}>{p.active ? 'Desactivar' : 'Activar'}</button>}
          </MoreOptions>
        </div>
      )}
      {history && (
        <div className="product-card-history">
          {/* Bloque 193: quién lo registró, cuándo y por dónde, y el último cambio de la ficha. */}
          <ul className="plain product-audit">
            {auditLines(p.audit).map((l) => <li key={l}><small>{l}</small></li>)}
          </ul>
          {history.length === 0 ? (
            <small className="muted">Sin cambios de precio registrados.</small>
          ) : (
            <ul className="plain">
              {history.map((c) => (
                <li key={c.id}>
                  <small>
                    {when(c.createdAt)} · {formatPEN(c.oldPriceCents)} → <strong>{formatPEN(c.newPriceCents)}</strong> · {c.user}
                  </small>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}
