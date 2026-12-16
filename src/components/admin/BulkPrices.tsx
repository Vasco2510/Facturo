import { useMemo, useState } from 'react';
import { bulkPricePlan, bulkPriceProblem, type BulkPriceInput, type BulkScope } from '../../domain/bulkPrice';
import { formatPEN, parsePEN } from '../../domain/money';
import type { Product } from '../../domain/types';
import type { Supplier } from '../../domain/suppliers';
import { repo } from '../../data';

/** Cambio de precios en lote (bloque 63): vista previa y luego se aplica todo junto. */
export function BulkPrices(props: { products: Product[]; suppliers: Supplier[]; categories: string[]; user: string; onDone: (msg: string) => void }) {
  const [scopeKind, setScopeKind] = useState<BulkScope['kind']>('category');
  const [category, setCategory] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [mode, setMode] = useState<BulkPriceInput['mode']>('percent');
  const [direction, setDirection] = useState<1 | -1>(1);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const input = useMemo<BulkPriceInput | { error: string }>(() => {
    const scope: BulkScope = scopeKind === 'all' ? { kind: 'all' } : scopeKind === 'category' ? { kind: 'category', category } : { kind: 'supplier', supplierId };
    let n: number | null;
    if (mode === 'percent') n = value.trim() === '' ? 0 : Number(value.replace(',', '.'));
    else n = value.trim() === '' ? 0 : parsePEN(value);
    if (n == null || !Number.isFinite(n) || n < 0) return { error: 'Escribe un número positivo; elige si sube o baja' };
    const i: BulkPriceInput = { scope, mode, value: direction * n };
    const p = bulkPriceProblem(i);
    return p ? { error: p } : i;
  }, [scopeKind, category, supplierId, mode, direction, value]);

  const plan = 'error' in input ? null : bulkPricePlan(props.products, input);

  async function apply() {
    if (!plan || 'error' in input) return;
    if (!confirm(`¿Cambiar el precio de ${plan.apply.length} producto${plan.apply.length === 1 ? '' : 's'}? Cada cambio queda en el historial de precios.`)) return;
    setBusy(true);
    setError(null);
    try {
      const done = await repo.applyBulkPrices(input, props.user);
      setValue('');
      props.onDone(`Precios cambiados: ${done.apply.length}${done.blocked.length ? ` (${done.blocked.length} quedaron igual, revisa sus precios por mayor)` : ''}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="bulk-prices">
      <summary>Cambiar precios en lote</summary>
      <div className="row">
        <label>
          A qué productos{' '}
          <select value={scopeKind} onChange={(e) => setScopeKind(e.target.value as BulkScope['kind'])}>
            <option value="category">Una categoría</option>
            <option value="supplier">Un proveedor</option>
            <option value="all">Todos los activos</option>
          </select>
        </label>
        {scopeKind === 'category' && (
          <select aria-label="Categoría" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Elige…</option>
            {props.categories.map((c) => <option key={c} value={c}>{c}</option>)}
            <option value="Sin categoría">Sin categoría</option>
          </select>
        )}
        {scopeKind === 'supplier' && (
          <select aria-label="Proveedor" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">Elige…</option>
            {props.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
      </div>
      <div className="row">
        <select aria-label="Sube o baja" value={direction} onChange={(e) => setDirection(Number(e.target.value) as 1 | -1)}>
          <option value={1}>Subir</option>
          <option value={-1}>Bajar</option>
        </select>
        <input aria-label={mode === 'percent' ? 'Porcentaje' : 'Monto en soles'} inputMode="decimal" placeholder={mode === 'percent' ? '10' : '0.50'} value={value} onChange={(e) => setValue(e.target.value)} />
        <select aria-label="En porcentaje o en soles" value={mode} onChange={(e) => setMode(e.target.value as BulkPriceInput['mode'])}>
          <option value="percent">%</option>
          <option value="amount">S/</option>
        </select>
        <span className="muted">Se redondea a 10 céntimos.</span>
      </div>
      {'error' in input && value.trim() !== '' && <p className="muted">{input.error}</p>}
      {plan && (
        <>
          <p>
            Cambian {plan.apply.length}
            {plan.blocked.length ? `, ${plan.blocked.length} con aviso (quedan igual)` : ''}
            {plan.unchanged ? `, ${plan.unchanged} sin cambio por el redondeo` : ''}.
          </p>
          {plan.rows.length > 0 && (
            <table>
              <thead>
                <tr><th>Producto</th><th>Ahora</th><th>Nuevo</th><th></th></tr>
              </thead>
              <tbody>
                {plan.rows.map((r) => (
                  <tr key={r.productId} className={r.problem ? 'warn' : undefined}>
                    <td>{r.name}</td>
                    <td>{formatPEN(r.oldCents)}</td>
                    <td>{formatPEN(r.newCents)}</td>
                    <td>{r.problem ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <button type="button" disabled={busy || !plan.apply.length} onClick={apply}>
            Aplicar a {plan.apply.length} producto{plan.apply.length === 1 ? '' : 's'}
          </button>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </details>
  );
}
