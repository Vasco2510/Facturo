/**
 * Buscadores web para los precios de mercado (bloque 237): una cadena como la de la IA (bloque 225). Se usan en este
 * orden los que tengan clave: Tavily (cupo gratis mensual más grande), Serper (resultados de Google, Perú), Brave
 * (crédito gratis mensual) y SerpApi (el más chico, al final). Si uno agota su cupo, la clave es mala o se cae, queda
 * en pausa un rato y se pasa al siguiente; nunca se insiste contra uno que ya dijo que no.
 *
 * Aquí solo se arma cada pedido y se lee cada respuesta a una forma común (`WebItem`); la consulta y los precios están
 * en livePrices.ts. Las claves son secretos del servidor (Worker de Cloudflare / `.env.local`), nunca del navegador:
 * los nombres de sus variables y su lectura están en worker/webKeys.ts, fuera de src/.
 */

export type WebProviderId = 'tavily' | 'serper' | 'brave' | 'serpapi';

/** Un resultado de cualquier buscador: título, enlace y los textos donde puede estar el precio. */
export interface WebItem {
  title: string;
  url: string;
  text: string[];
}

export interface WebRequest {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
}

export interface WebProvider {
  id: WebProviderId;
  label: string;
  request(q: string, key: string): WebRequest;
  /** Los resultados; null = la respuesta no tiene la forma esperada. */
  items(json: unknown): WebItem[] | null;
}

/** «Chocolate Sublime 30 g precio»: la forma de búsqueda que mejor trae precios. */
export const webQuery = (q: string): string => `${q} precio`;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): unknown[] | null => (Array.isArray(v) ? v : null);

function toItems(rows: unknown[] | null, pick: (r: Record<string, unknown>) => WebItem): WebItem[] | null {
  if (!rows) return null;
  return rows
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object' && !Array.isArray(r))
    .map(pick)
    .filter((i) => i.url && i.title);
}

const JSON_HEADERS = { accept: 'application/json', 'content-type': 'application/json' };

export const WEB_PROVIDERS: readonly WebProvider[] = [
  {
    id: 'tavily',
    label: 'Tavily',
    request: (q, key) => ({
      url: 'https://api.tavily.com/search',
      method: 'POST',
      headers: { ...JSON_HEADERS, authorization: `Bearer ${key}` },
      body: JSON.stringify({ query: webQuery(q), max_results: 10, search_depth: 'basic', include_answer: false }),
    }),
    items: (json) => toItems(list((json as { results?: unknown } | null)?.results), (r) => ({ title: str(r.title), url: str(r.url), text: [str(r.content)] })),
  },
  {
    id: 'serper',
    label: 'Serper',
    request: (q, key) => ({
      url: 'https://google.serper.dev/search',
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-api-key': key },
      body: JSON.stringify({ q: webQuery(q), gl: 'pe', hl: 'es', num: 10 }),
    }),
    items: (json) =>
      toItems(list((json as { organic?: unknown } | null)?.organic), (r) => ({
        title: str(r.title),
        url: str(r.link),
        text: [str(r.snippet), str(r.price), typeof r.price === 'number' ? `S/ ${r.price}` : ''],
      })),
  },
  {
    id: 'brave',
    label: 'Brave',
    request: (q, key) => ({
      url: `https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({ q: webQuery(q), count: '10', search_lang: 'es', safesearch: 'strict' })}`,
      method: 'GET',
      headers: { accept: 'application/json', 'x-subscription-token': key },
    }),
    items: (json) =>
      toItems(list((json as { web?: { results?: unknown } } | null)?.web?.results), (r) => ({
        title: str(r.title),
        url: str(r.url),
        text: [str(r.description), ...(Array.isArray(r.extra_snippets) ? r.extra_snippets.map(str) : [])],
      })),
  },
  {
    id: 'serpapi',
    label: 'SerpApi',
    request: (q, key) => ({
      url: `https://serpapi.com/search.json?${new URLSearchParams({ engine: 'google', q: webQuery(q), gl: 'pe', hl: 'es', num: '10', api_key: key })}`,
      method: 'GET',
      headers: { accept: 'application/json' },
    }),
    items: (json) =>
      toItems(list((json as { organic_results?: unknown } | null)?.organic_results), (r) => {
        const rich = (r.rich_snippet as { top?: { extensions?: unknown; detected_extensions?: { price?: unknown } } } | undefined)?.top;
        return {
          title: str(r.title),
          url: str(r.link),
          text: [str(r.snippet), ...(Array.isArray(rich?.extensions) ? rich.extensions.map(str) : []), typeof rich?.detected_extensions?.price === 'number' ? `S/ ${rich.detected_extensions.price}` : ''],
        };
      }),
  },
];

export type WebKeys = Partial<Record<WebProviderId, string>>;

/** Una clave que no sirve (vacía, corta o de relleno) no cuenta: así el buscador ni se intenta. */
export function usableKey(v: string | undefined): string | undefined {
  const k = v?.trim();
  return k && k.length >= 8 && !/^(x+|tu[-_ ]?clave.*|changeme|\.\.\.)$/i.test(k) ? k : undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Pausas: qué hacer con cada respuesta

/** ok = respondió bien; cupo = se acabó (429/402); clave = no autorizada (401/403); caido = red, tiempo o 5xx; raro = otra cosa. */
export type WebOutcome = 'ok' | 'cupo' | 'clave' | 'caido' | 'raro';

export function outcomeOf(status: number | null): WebOutcome {
  if (status === null || status >= 500) return 'caido';
  if (status === 429 || status === 402) return 'cupo';
  if (status === 401 || status === 403) return 'clave';
  if (status >= 200 && status < 300) return 'ok';
  return 'raro';
}

/** Cuánto descansa un buscador después de cada tipo de falla. */
export const WEB_PAUSE_MS: Record<Exclude<WebOutcome, 'ok'>, number> = {
  cupo: 60 * 60 * 1000,
  clave: 6 * 60 * 60 * 1000,
  caido: 60 * 1000,
  raro: 5 * 60 * 1000,
};

/** Buscador → hasta cuándo está en pausa (ms). Se comparte entre consultas del mismo servidor. */
export type WebPauses = Map<WebProviderId, number>;

export function pauseProvider(pauses: WebPauses, id: WebProviderId, outcome: WebOutcome, now: number): void {
  if (outcome === 'ok') pauses.delete(id);
  else pauses.set(id, now + WEB_PAUSE_MS[outcome]);
}

/** Los buscadores que se pueden usar ahora, en orden: con clave y sin pausa. */
export function activeProviders(keys: WebKeys, pauses: WebPauses, now: number): WebProvider[] {
  return WEB_PROVIDERS.filter((p) => keys[p.id] && (pauses.get(p.id) ?? 0) <= now);
}
