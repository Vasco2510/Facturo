/**
 * Vitrina › Mercado (bloque 228): el precio de cada producto contra las últimas lecturas de Plaza Vea, Metro, Wong y
 * Tottus. Los precios los junta `npm run precios:mercado` en la PC; con la nube se cargan con
 * `bash scripts/db-apply.sh --precios`; sin nube, aquí se importa el archivo `precios-AAAA-MM-DD.json`.
 */
import { useEffect, useMemo, useState } from 'react';
import { backend, repo } from '../../data';
import { diffText, marketReport, marketSummary, storeLabel, type MarketFilter } from '../../domain/marketCompare';
import { readMarketFile, type MarketPrice } from '../../domain/marketPrices';
import { formatPEN } from '../../domain/money';
import { productLabel } from '../../domain/productProfile';
import type { Product } from '../../domain/types';

const FILTERS: { id: MarketFilter; label: string }[] = [
  { id: 'todos', label: 'Todos' },
  { id: 'caros', label: 'Muy caros' },
  { id: 'baratos', label: 'Muy baratos' },
];

export function MarketView() {
  const [products, setProducts] = useState<Product[]>([]);
  const [prices, setPrices] = useState<MarketPrice[]>([]);
  const [filter, setFilter] = useState<MarketFilter>('todos');
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [p, m] = await Promise.all([repo.listProducts(), repo.listMarketPrices()]);
      setProducts(p);
      setPrices(m);
    } catch (e) {
      setMessage({ text: (e as Error).message, kind: 'error' });
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => void load(), []);

  const now = new Date();
  const all = useMemo(() => marketReport(products, prices, now), [products, prices]);
  const rows = filter === 'todos' ? all : all.filter((r) => r.comparison.alert === (filter === 'caros' ? 'caro' : 'barato'));
  const summary = marketSummary(all);
  const newest = prices.reduce<string | null>((a, p) => (!a || p.at > a ? p.at : a), null);

  async function importFile(file: File) {
    setMessage(null);
    const r = readMarketFile(await file.text());
    if ('error' in r) return setMessage({ text: r.error, kind: 'error' });
    try {
      const total = await repo.importMarketPrices(r.prices);
      setMessage({ text: `Listo: ${r.prices.length} lecturas importadas${r.skipped ? ` (${r.skipped} no válidas se descartaron)` : ''}; ahora hay ${total}.`, kind: 'ok' });
      await load();
    } catch (e) {
      setMessage({ text: (e as Error).message, kind: 'error' });
    }
  }

  return (
    <section className="market" aria-labelledby="market-title">
      <h2 id="market-title">Comparar con el mercado</h2>
      <p className="muted">
        Tus precios contra los de Plaza Vea, Metro, Wong y Tottus (sus tiendas en internet). Se avisa cuando estás 15 % o más por
        encima o por debajo del promedio. Las lecturas marcadas «por nombre» se emparejaron por el nombre y el contenido, no por el
        código: revísalas antes de cambiar un precio.
      </p>
      {backend.kind === 'local' ? (
        <label className="field">
          Importar precios (archivo precios-AAAA-MM-DD.json de <code>npm run precios:mercado</code>)
          <input type="file" accept="application/json,.json" onChange={(e) => e.target.files?.[0] && void importFile(e.target.files[0])} />
        </label>
      ) : (
        <p className="muted">Los precios se cargan desde la PC con <code>bash scripts/db-apply.sh --precios</code>.</p>
      )}
      {message && <p className={message.kind === 'error' ? 'error' : 'ok-text'} role="status">{message.text}</p>}
      {loading ? (
        <p className="muted">Cargando…</p>
      ) : prices.length === 0 ? (
        <p className="muted">Todavía no hay precios del mercado.</p>
      ) : (
        <>
          <p>
            {summary.compared} productos comparados · <strong>{summary.caros}</strong> muy caros · <strong>{summary.baratos}</strong> muy baratos
            {newest ? ` · última lectura ${new Date(newest).toLocaleDateString('es-PE', { timeZone: 'America/Lima' })}` : ''}
          </p>
          <div role="radiogroup" aria-label="Qué productos ver" className="row">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" role="radio" aria-checked={filter === f.id} className={filter === f.id ? 'selected' : ''} onClick={() => setFilter(f.id)}>
                {f.label}
              </button>
            ))}
          </div>
          {rows.length === 0 ? (
            <p className="muted">Ningún producto en este grupo.</p>
          ) : (
            <table className="market-table">
              <thead>
                <tr><th>Producto</th><th>Tu precio</th><th>Mercado</th><th>Diferencia</th></tr>
              </thead>
              <tbody>
                {rows.map(({ product, comparison: c }) => (
                  <tr key={product.id} className={c.alert ? `market-${c.alert}` : undefined}>
                    <td>{productLabel(product)}</td>
                    <td>{formatPEN(product.priceCents)}</td>
                    <td>
                      {c.prices.map((p) => (
                        <span key={p.store} className="market-price">
                          {p.url ? <a href={p.url} target="_blank" rel="noreferrer noopener">{storeLabel(p.store)}</a> : storeLabel(p.store)} {formatPEN(p.priceCents)}
                          {p.offer ? ' (oferta)' : ''}
                          {p.match === 'nombre' ? ' · por nombre' : ''}
                        </span>
                      ))}
                    </td>
                    <td>{c.alert ? <strong>{diffText(c)}</strong> : diffText(c)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}

/** Una línea para mostrar junto a un precio: «Plaza Vea S/ 4.90 · Tottus S/ 5.10 (hace 3 días) — 12 % más caro…». */
export function MarketLine({ line, alert, diff }: { line: string; alert: 'caro' | 'barato' | null; diff: string }) {
  return (
    <small className={`market-line${alert ? ` market-${alert}` : ''}`}>
      Mercado: {line}{alert ? ` — ${diff}` : ''}
    </small>
  );
}
