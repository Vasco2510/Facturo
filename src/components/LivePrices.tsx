import { useEffect, useState } from 'react';
import { liveQueryText, liveRange, type LiveAnswer } from '../domain/livePrices';
import { prefillFromLive, type FichaPrefill } from '../domain/fichaFill';
import { searchableBarcode } from '../domain/marketPrices';
import { formatPEN } from '../domain/money';
import type { ScanLookup } from '../domain/catalogLookup';
import { Ico } from './Ico';

interface Props {
  code: string;
  /** Catálogo base y, si está encendida, la base pública: de ahí sale el nombre a buscar. */
  lookup: ScanLookup;
  online: boolean;
  /** Pide los precios (`fetchLivePrices` de src/lookup); en las pruebas, uno falso. */
  fetchPrices: (ean: string, q: string, signal: AbortSignal) => Promise<LiveAnswer | null>;
  /** «Completar ficha» (bloque 236): llena el alta rápida con lo encontrado. Sin la prop, no hay botón. */
  onComplete?: (prefill: FichaPrefill) => void;
  /** Para el render en servidor: el estado ya resuelto. */
  initial?: State;
}

type Named = { name: string; brand?: string; content?: string };

type State =
  | { status: 'buscando'; title: string }
  | { status: 'listo'; title: string; answer: LiveAnswer; info?: Named }
  | { status: 'sin-red'; title: string };

/** El nombre sugerido no puede frenar la búsqueda: si tarda más que esto, se busca solo por código. */
const NAME_WAIT_MS = 1_200;

/**
 * Precio de mercado de un código que no está registrado (bloque 232): «Chocolate Sublime 30 g» y debajo un precio por
 * tienda, del más barato al más caro, con enlace a la ficha de la tienda. Solo para EAN/UPC reales.
 */
export function LivePrices({ code, lookup, online, fetchPrices, onComplete, initial }: Props) {
  const [state, setState] = useState<State>(initial ?? { status: 'buscando', title: `Código ${code}` });

  useEffect(() => {
    if (initial || !searchableBarcode(code)) return;
    const ctrl = new AbortController();
    let alive = true;
    void (async () => {
      const named = await Promise.race([
        lookup.lookup(code, { online }).catch(() => null),
        new Promise<null>((r) => setTimeout(() => r(null), NAME_WAIT_MS)),
      ]);
      const q = named?.status === 'found' ? liveQueryText(named.info) : '';
      const title = q || `Código ${code}`;
      if (alive) setState({ status: 'buscando', title });
      const answer = await fetchPrices(code, q, ctrl.signal);
      if (!alive) return;
      // Sin sugerencia del catálogo, el nombre lo da la tienda que lo encontró por código.
      const storeName = q ? '' : answer?.results.find((r) => r.match === 'codigo')?.name ?? '';
      const info = named?.status === 'found' ? { name: named.info.name, ...(named.info.brand ? { brand: named.info.brand } : {}), ...(named.info.content ? { content: named.info.content } : {}) } : undefined;
      setState(answer ? { status: 'listo', title: storeName || title, answer, ...(info ? { info } : {}) } : { status: 'sin-red', title });
    })();
    return () => {
      alive = false;
      ctrl.abort();
    };
  }, [code, online, lookup, fetchPrices, initial]);

  if (!searchableBarcode(code)) return null;
  const range = state.status === 'listo' ? liveRange(state.answer.results) : null;
  return (
    <section className="live-prices" aria-live="polite" aria-label="Precio en otras tiendas">
      <p className="live-prices-title">
        <Ico name="etiqueta" /> <strong>{state.title}</strong>
      </p>
      {state.status === 'buscando' && <p className="muted">Buscando precios en supermercados y tiendas…</p>}
      {state.status === 'sin-red' && <p className="muted">No se pudo consultar las tiendas ahora (sin conexión).</p>}
      {state.status === 'listo' && (state.answer.results.length ? (
        <>
          <ul className="live-prices-list">
            {state.answer.results.map((p) => (
              <li key={`${p.source}-${p.url}`}>
                <span className="live-store">{p.label}</span>
                <strong className="live-price">{formatPEN(p.priceCents)}</strong>
                {p.offer && <span className="badge">oferta</span>}
                {p.url && (
                  <a href={p.url} target="_blank" rel="noopener noreferrer" className="live-link" title={p.name}>
                    {p.match === 'codigo' ? 'ver' : p.name}
                  </a>
                )}
              </li>
            ))}
          </ul>
          {range && range.min !== range.max && <small className="muted">Entre {formatPEN(range.min)} y {formatPEN(range.max)} · promedio {formatPEN(range.avg)}</small>}
          {state.answer.failed.length > 0 && <small className="muted"> · No respondieron: {state.answer.failed.join(', ')}</small>}
          {onComplete && (
            <div className="live-actions">
              <button type="button" className="live-complete" onClick={() => onComplete(prefillFromLive({ title: state.title, info: state.info, results: state.answer.results }))}>
                Completar ficha
              </button>
              <small className="muted">con el nombre, la presentación y el precio promedio</small>
            </div>
          )}
          {state.answer.results.some((r) => r.match === 'web') && <p className="muted live-note">Los precios de la web son los que muestra cada sitio: pueden no estar al día.</p>}
        </>
      ) : (
        <p className="muted">
          {state.answer.failed.length && !state.answer.notFound.length ? 'Las tiendas no respondieron a tiempo.' : `No lo encontramos en ${state.answer.web ? 'las tiendas ni en la web' : 'Plaza Vea, Metro, Wong, Tottus ni Makro'}.`}
        </p>
      ))}
    </section>
  );
}
