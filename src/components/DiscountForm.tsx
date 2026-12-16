import { useState } from 'react';
import { discountCents, discountProblem, type DiscountInput } from '../domain/discount';
import { formatPEN, parsePEN } from '../domain/money';
import { requireAdminPin } from '../data/adminPin';

/**
 * Descuento por línea o a toda la venta. Siempre con motivo y con el PIN de administrador,
 * porque baja lo que se cobra. Queda guardado en la venta para auditoría.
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
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const parsed = kind === 'percent' ? Number(value.replace(',', '.')) : parsePEN(value);
  const draft: DiscountInput | null = parsed == null || !Number.isFinite(parsed) ? null : { kind, value: parsed, reason, approvedBy: 'Admin' };
  const preview = draft && !discountProblem({ ...draft, reason: 'xxx' }, baseCents) ? discountCents(draft, baseCents) : null;

  async function apply() {
    setError(null);
    if (!draft) return setError(kind === 'percent' ? 'Porcentaje inválido' : 'Monto inválido');
    const problem = discountProblem(draft, baseCents);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await requireAdminPin(pin);
      onApply({ ...draft, reason: draft.reason.trim() });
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
      <label className="field">PIN de administrador <input type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && apply()} /></label>
      {error && <p className="error">{error}</p>}
      <div className="row end">
        {onRemove && current && <button type="button" onClick={onRemove} disabled={busy}>Quitar descuento</button>}
        <button type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
        <button type="button" className="primary" onClick={apply} disabled={busy}>Aplicar</button>
      </div>
    </div>
  );
}
