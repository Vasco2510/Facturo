import { useState } from 'react';
import { discountCents, discountProblem, type DiscountInput } from '../domain/discount';
import { formatPEN, parsePEN } from '../domain/money';
import { useAuthorizer } from './Authorizer';

/**
 * Descuento por línea o a toda la venta. Siempre con motivo y lo autoriza un usuario con el permiso
 * «Dar descuentos» (él mismo si lo tiene, o otro con su PIN), porque baja lo que se cobra.
 * Queda guardado en la venta quién autorizó, para auditoría.
 */
export function DiscountForm({ title, baseCents, current, onApply, onRemove, onCancel }: {
  title: string;
  baseCents: number;
  current?: DiscountInput | null;
  onApply: (d: DiscountInput) => void;
  onRemove?: () => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<DiscountInput['kind']>(current?.kind ?? 'percent');
  const [value, setValue] = useState(current ? (current.kind === 'percent' ? String(current.value) : (current.value / 100).toFixed(2)) : '');
  const [reason, setReason] = useState(current?.reason ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const authorizer = useAuthorizer('descuento', () => void apply());

  const parsed = kind === 'percent' ? Number(value.replace(',', '.')) : parsePEN(value);
  const draft: DiscountInput | null = parsed == null || !Number.isFinite(parsed) ? null : { kind, value: parsed, reason };
  const preview = draft && !discountProblem({ ...draft, reason: 'xxx' }, baseCents) ? discountCents(draft, baseCents) : null;

  async function apply() {
    setError(null);
    if (!draft) return setError(kind === 'percent' ? 'Porcentaje inválido' : 'Monto inválido');
    const problem = discountProblem(draft, baseCents);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      const auth = await authorizer.check();
      onApply({ ...draft, reason: draft.reason.trim(), approvedBy: auth.user.name });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="card inset discount-form">
      <strong>{title}</strong>
      <small className="muted">Importe: {formatPEN(baseCents)}</small>
      <div className="row wrap">
        <button type="button" className={kind === 'percent' ? 'primary' : ''} onClick={() => setKind('percent')}>%</button>
        <button type="button" className={kind === 'amount' ? 'primary' : ''} onClick={() => setKind('amount')}>S/</button>
        <label className="field grow">
          {kind === 'percent' ? 'Porcentaje' : 'Monto (S/)'}
          <input autoFocus inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder={kind === 'percent' ? '10' : '0.00'} />
        </label>
      </div>
      {preview != null && <small>Descuenta {formatPEN(preview)} · queda {formatPEN(baseCents - preview)}</small>}
      <label className="field">Motivo <input value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} placeholder="Ej.: fecha de vencimiento próxima" /></label>
      {authorizer.fields}
      {error && <p className="error">{error}</p>}
      <div className="row end">
        {onRemove && current && <button type="button" onClick={onRemove} disabled={busy}>Quitar descuento</button>}
        <button type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
        <button type="button" className="primary" onClick={apply} disabled={busy || !authorizer.available}>Aplicar</button>
      </div>
    </div>
  );
}
