import { productLabel } from '../../domain/productProfile';
import { useEffect, useMemo, useState } from 'react';
import { categoryCountPlan, categoryCountProblem, categoryProducts, countCategories, type CategoryCountEntry } from '../../domain/categoryCount';
import { formatPEN } from '../../domain/money';
import { parseQty } from '../../domain/scale';
import type { Product } from '../../domain/types';
import { repo } from '../../data';

/** Conteo por categoría (bloque 70): se cuenta toda una categoría y las diferencias se ajustan juntas. */
export function CategoryCount({ user }: { user: string }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [category, setCategory] = useState('');
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [seen, setSeen] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('Conteo cíclico');
  const [message, setMessage] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => repo.listProducts().then(setProducts);
  useEffect(() => {
    void load();
  }, []);

  const categories = useMemo(() => countCategories(products), [products]);
  const list = useMemo(() => (category ? categoryProducts(products, category) : []), [products, category]);
  const entries: CategoryCountEntry[] = Object.entries(counts)
    .filter(([, v]) => v.trim() !== '')
    .map(([productId, v]) => ({ productId, counted: parseQty(v), systemSeen: seen[productId] }));
  const plan = categoryCountPlan(products, category, entries);
  const rowOf = new Map(plan.rows.map((r) => [r.productId, r]));
  const problem = category ? categoryCountProblem(category, reason, plan) : null;

  function pick(c: string) {
    setCategory(c);
    setCounts({});
    setSeen({});
    setMessage(null);
  }

  function setCount(p: Product, v: string) {
    setCounts((c) => ({ ...c, [p.id]: v }));
    // El stock que se vio al empezar a contar ese producto.
    setSeen((s) => (p.id in s ? s : { ...s, [p.id]: p.stock }));
  }

  async function apply() {
    if (problem) return setMessage({ text: problem, kind: 'error' });
    if (!confirm(`¿Ajustar ${plan.withDiff} producto${plan.withDiff === 1 ? '' : 's'} de ${category}? Cada ajuste queda en el kardex.`)) return;
    setBusy(true);
    try {
      const done = await repo.applyCategoryCount({ category, entries, reason, user });
      setMessage({ text: `Conteo de ${category} guardado: ${done.withDiff} ajuste${done.withDiff === 1 ? '' : 's'} de ${done.counted} contados.`, kind: 'ok' });
      setCounts({});
      setSeen({});
      await load();
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : String(e), kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <p className="muted">Elige una categoría, escribe lo que contaste en el estante y ajusta todo junto. Lo que dejes en blanco no cambia.</p>
      <label>
        Categoría{' '}
        <select value={category} onChange={(e) => pick(e.target.value)} aria-label="Categoría a contar">
          <option value="">Elige…</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      {message && <p className={message.kind === 'error' ? 'error' : 'ok'}>{message.text}</p>}
      {category && (
        <>
          <table>
            <thead>
              <tr>
                <th>Producto</th>
                <th className="num">Sistema</th>
                <th className="num">Contado</th>
                <th className="num">Diferencia</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => {
                const r = rowOf.get(p.id);
                return (
                  <tr key={p.id}>
                    <td>
                      {productLabel(p)}
                      {r?.error && <div className="error small">{r.error}</div>}
                    </td>
                    <td className="num">{p.stock}</td>
                    <td className="num">
                      <input
                        inputMode="decimal"
                        style={{ width: '6em' }}
                        aria-label={`Contado de ${productLabel(p)}`}
                        value={counts[p.id] ?? ''}
                        onChange={(e) => setCount(p, e.target.value)}
                      />
                    </td>
                    <td className="num">{r && !r.error && r.diff !== 0 ? `${r.diff > 0 ? '+' : ''}${r.diff}` : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p>
            Contados: {plan.counted} · con diferencia: {plan.withDiff}
            {plan.withDiff > 0 && (
              <>
                {' '}
                · faltan {plan.missingUnits} · sobran {plan.extraUnits} · valor de la diferencia: {formatPEN(plan.diffCostCents)}
                {plan.withoutCost > 0 && ` (${plan.withoutCost} sin costo)`}
              </>
            )}
          </p>
          <div className="row">
            <input aria-label="Motivo del conteo" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Motivo" />
            <button className="primary" disabled={busy || !!problem} onClick={() => void apply()}>
              Ajustar diferencias
            </button>
          </div>
          {problem && plan.counted > 0 && <p className="muted">{problem}</p>}
        </>
      )}
    </div>
  );
}
