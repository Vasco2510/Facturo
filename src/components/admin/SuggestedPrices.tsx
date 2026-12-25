import { useEffect, useMemo, useState } from 'react';
import { formatPEN } from '../../domain/money';
import type { BulkScope } from '../../domain/bulkPrice';
import { NO_CATEGORY, categoryKey, endingsText, parseEndings, suggestedPlan, suggestedProblem, validMarginPct, type PricingConfig, type SuggestOnly, type SuggestedPriceInput } from '../../domain/suggestedPrice';
import { settingsProblem } from '../../domain/settings';
import type { Product } from '../../domain/types';
import type { Supplier } from '../../domain/suppliers';
import { useSettings } from '../../settings/SettingsContext';
import { repo } from '../../data';
import { compareWithMarket, diffText, pricesByCode } from '../../domain/marketCompare';
import type { MarketPrice } from '../../domain/marketPrices';
import { MarketLine } from './MarketView';

const numText = (n: number) => String(n).replace('.', ',');
const parseNum = (t: string): number | null => {
  const v = Number(t.trim().replace(',', '.').replace(/%$/, '').trim());
  return t.trim() !== '' && Number.isFinite(v) ? v : null;
};

/** Precio sugerido desde el costo (bloque 156): márgenes por categoría, vista previa y aplicar en lote. */
export function SuggestedPrices(props: { products: Product[]; suppliers: Supplier[]; categories: string[]; user: string; onDone: (msg: string) => void }) {
  const { settings, save } = useSettings();
  const [scopeKind, setScopeKind] = useState<BulkScope['kind']>('all');
  const [category, setCategory] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [only, setOnly] = useState<SuggestOnly>('ambos');
  const [defaultPct, setDefaultPct] = useState(() => numText(settings.pricing.defaultPct));
  const [endings, setEndings] = useState(() => endingsText(settings.pricing.endings));
  const [byCategory, setByCategory] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(settings.pricing.byCategory).map(([k, v]) => [k, numText(v)])));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Bloque 228: el sugerido junto a los precios del mercado (si hay lecturas).
  const [market, setMarket] = useState<MarketPrice[]>([]);
  useEffect(() => {
    let alive = true;
    repo.listMarketPrices().then((m) => alive && setMarket(m), () => {});
    return () => {
      alive = false;
    };
  }, []);
  const byCode = useMemo(() => pricesByCode(market), [market]);
  const byId = useMemo(() => new Map(props.products.map((p) => [p.id, p])), [props.products]);

  // Categorías con productos y las que ya tienen margen propio.
  const rowsOfCategories = useMemo(() => {
    const seen = new Map<string, string>();
    for (const c of [...props.categories, NO_CATEGORY]) if (!seen.has(categoryKey(c))) seen.set(categoryKey(c), c);
    for (const k of Object.keys(settings.pricing.byCategory)) if (!seen.has(k)) seen.set(k, k);
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1], 'es'));
  }, [props.categories, settings.pricing.byCategory]);

  const config = useMemo<PricingConfig | { error: string }>(() => {
    const d = parseNum(defaultPct);
    if (d == null || !validMarginPct(d)) return { error: 'El margen general debe estar entre 0 y 500 %, con hasta un decimal' };
    const e = parseEndings(endings);
    if (!e) return { error: 'Terminaciones: números de 0 a 99 separados por coma, por ejemplo .10 .50 .90' };
    const by: Record<string, number> = {};
    for (const [k, t] of Object.entries(byCategory)) {
      if (t.trim() === '') continue;
      const v = parseNum(t);
      if (v == null || !validMarginPct(v)) return { error: `El margen de ${k} debe estar entre 0 y 500 %` };
      by[k] = v;
    }
    return { defaultPct: d, byCategory: by, endings: e };
  }, [defaultPct, endings, byCategory]);

  const input = useMemo<SuggestedPriceInput | { error: string }>(() => {
    if ('error' in config) return config;
    const scope: BulkScope = scopeKind === 'all' ? { kind: 'all' } : scopeKind === 'category' ? { kind: 'category', category } : { kind: 'supplier', supplierId };
    const i: SuggestedPriceInput = { scope, only, config, minMarginPct: settings.minMarginPct };
    const p = suggestedProblem(i);
    return p ? { error: p } : i;
  }, [config, scopeKind, category, supplierId, only, settings.minMarginPct]);

  const plan = 'error' in input ? null : suggestedPlan(props.products, input);

  async function saveConfig() {
    if ('error' in config) return setError(config.error);
    const next = { ...settings, pricing: config };
    const problem = settingsProblem(next);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await save(next, props.user);
      setError(null);
      props.onDone('Márgenes y terminaciones guardados');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!plan || 'error' in input) return;
    if (!confirm(`¿Poner precio a ${plan.apply.length} producto${plan.apply.length === 1 ? '' : 's'}? Cada cambio queda en el historial de precios y en la bitácora. Los inactivos siguen inactivos.`)) return;
    setBusy(true);
    setError(null);
    try {
      const done = await repo.applySuggestedPrices(input, props.user);
      props.onDone(`Precios sugeridos aplicados: ${done.apply.length}${done.blocked.length ? ` (${done.blocked.length} quedaron igual, revisa sus precios por mayor)` : ''}${done.noCost.length ? `; ${done.noCost.length} sin costo` : ''}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="bulk-prices suggested-prices">
      <summary>Precio sugerido desde el costo</summary>
      <p className="muted">Precio = costo × (1 + margen), redondeado hacia arriba a las terminaciones de tu tienda. Costo y precio incluyen IGV. Sirve también para los productos de la plantilla que esperan precio.</p>
      <div className="row">
        <label>
          Margen general (% sobre el costo){' '}
          <input aria-label="Margen general" inputMode="decimal" value={defaultPct} onChange={(e) => setDefaultPct(e.target.value)} />
        </label>
        <label>
          Terminaciones{' '}
          <input aria-label="Terminaciones" value={endings} onChange={(e) => setEndings(e.target.value)} />
        </label>
      </div>
      <details>
        <summary>Margen por categoría (vacío = el general)</summary>
        <table>
          <thead><tr><th>Categoría</th><th>Margen %</th></tr></thead>
          <tbody>
            {rowsOfCategories.map(([key, name]) => (
              <tr key={key}>
                <td>{name}</td>
                <td><input aria-label={`Margen de ${name}`} inputMode="decimal" placeholder={defaultPct} value={byCategory[key] ?? ''} onChange={(e) => setByCategory((m) => ({ ...m, [key]: e.target.value }))} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <div className="row">
        <button type="button" disabled={busy} onClick={saveConfig}>Guardar márgenes y terminaciones</button>
      </div>
      <div className="row">
        <label>
          A qué productos{' '}
          <select value={scopeKind} onChange={(e) => setScopeKind(e.target.value as BulkScope['kind'])}>
            <option value="all">Todos (también los inactivos)</option>
            <option value="category">Una categoría</option>
            <option value="supplier">Un proveedor</option>
          </select>
        </label>
        {scopeKind === 'category' && (
          <select aria-label="Categoría del precio sugerido" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Elige…</option>
            {props.categories.map((c) => <option key={c} value={c}>{c}</option>)}
            <option value={NO_CATEGORY}>{NO_CATEGORY}</option>
          </select>
        )}
        {scopeKind === 'supplier' && (
          <select aria-label="Proveedor del precio sugerido" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">Elige…</option>
            {props.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        <label>
          Cuáles{' '}
          <select value={only} onChange={(e) => setOnly(e.target.value as SuggestOnly)}>
            <option value="ambos">Sin precio o con margen bajo</option>
            <option value="sin-precio">Solo sin precio</option>
            <option value="margen-bajo">Solo con margen bajo</option>
          </select>
        </label>
      </div>
      {'error' in input && <p className="muted">{input.error}</p>}
      {plan && (
        <>
          <p>
            Reciben precio {plan.apply.length}
            {plan.blocked.length ? `, ${plan.blocked.length} con aviso (quedan igual)` : ''}
            {plan.noCost.length ? `, ${plan.noCost.length} sin costo (no se les puede sugerir)` : ''}
            {plan.ok ? `, ${plan.ok} ya están bien` : ''}.
          </p>
          {plan.rows.length > 0 && (
            <table>
              <thead>
                <tr><th>Producto</th><th>Costo</th><th>Ahora</th><th>Sugerido</th><th>Margen</th><th></th></tr>
              </thead>
              <tbody>
                {plan.rows.map((r) => (
                  <tr key={r.productId} className={r.problem ? 'warn' : undefined}>
                    <td>
                      {r.name}{r.active ? '' : ' (inactivo)'}
                      {(() => {
                        const p = byId.get(r.productId);
                        const c = p && compareWithMarket(p, byCode, new Date(), r.newCents);
                        return c ? <><br /><MarketLine line={c.line} alert={c.alert} diff={diffText(c)} /></> : null;
                      })()}
                    </td>
                    <td>{formatPEN(r.costCents)}</td>
                    <td>{r.oldCents > 0 ? formatPEN(r.oldCents) : 'sin precio'}</td>
                    <td>{formatPEN(r.newCents)}</td>
                    <td>{r.marginBefore != null ? `${r.marginBefore} % → ` : ''}{r.marginAfter} %</td>
                    <td>{r.problem ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {plan.noCost.length > 0 && (
            <details open>
              <summary>Sin costo ({plan.noCost.length}): anota el costo o registra su factura primero</summary>
              <ul>
                {plan.noCost.map((n) => <li key={n.productId}>{n.name}{n.active ? '' : ' (inactivo)'}</li>)}
              </ul>
            </details>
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
