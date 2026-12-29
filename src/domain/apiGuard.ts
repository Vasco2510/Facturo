/**
 * Guardián de `GET /api/precios` (bloque 238). La ruta es pública (la app no tiene sesión en el Worker), así que sin
 * esto cualquiera que conozca la URL podría gastar el cupo de los buscadores web (Tavily, Brave…) o usar el Worker
 * para golpear a las tiendas. Tres capas, en este orden:
 *
 * 1. **Solo desde la app**: el navegador marca cada pedido con `Sec-Fetch-Site` / `Origin` / `Referer`; un pedido de
 *    otra web (o un script sin esas cabeceras) recibe 403. Un script puede falsificarlas: esta capa solo corta el abuso
 *    casual y el uso desde páginas ajenas (CSRF); la defensa de verdad son las dos siguientes.
 * 2. **Caché compartida de 24 h** por producto (código + nombre): la segunda consulta del mismo producto no gasta cupo
 *    ni toca a las tiendas. Solo se guardan respuestas completas (sin fuentes caídas).
 * 3. **Límite por IP** (`PRICE_LIMIT` pedidos por minuto, lo que no salió de la caché): más que eso → 429 con
 *    `Retry-After`. En Cloudflare lo cuenta el binding de rate limiting; si falta o falla, un contador en memoria.
 *
 * Lógica pura: el Worker y el servidor de Vite le pasan el manejador real, el contador y la caché.
 */
import { readLiveQuery } from './livePrices';

/** Pedidos por IP en la ventana (los que salen de la caché no cuentan). */
export const PRICE_LIMIT = 30;
export const PRICE_WINDOW_MS = 60_000;
/** Cuánto vive una respuesta completa en la caché compartida. */
export const PRICE_CACHE_S = 24 * 60 * 60;

export interface LimitResult {
  ok: boolean;
  retryAfterS: number;
}

export type Limiter = (key: string, now: number) => LimitResult | Promise<LimitResult>;

/** Caché de respuestas (en Cloudflare, `caches.default`). Claves = URL canónica. */
export interface ResponseCache {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
}

export interface GuardDeps {
  limiter: Limiter;
  cache?: ResponseCache;
  now?: () => number;
}

const SECURITY_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
} as const;

function deny(status: number, error: string, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error }), { status, headers: { ...SECURITY_HEADERS, 'cache-control': 'no-store', ...extra } });
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/** IP del cliente: la que pone Cloudflare; detrás de otro proxy, la primera de X-Forwarded-For. */
export function clientKey(headers: Headers): string {
  const ip = headers.get('cf-connecting-ip') ?? headers.get('x-forwarded-for')?.split(',')[0] ?? '';
  return ip.trim().slice(0, 64) || 'sin-ip';
}

/**
 * ¿El pedido viene de una página de este mismo sitio? `Sec-Fetch-Site` (todos los navegadores actuales) manda; si no
 * está, `Origin` o `Referer` deben ser del mismo host. Sin ninguna de las tres = no es un navegador en la app.
 */
export function fromOurApp(request: Request): boolean {
  const host = new URL(request.url).host;
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return false;
  const origin = request.headers.get('origin');
  if (origin && origin !== 'null') return hostOf(origin) === host;
  if (site === 'same-origin') return true;
  const referer = request.headers.get('referer');
  return referer ? hostOf(referer) === host : false;
}

/** Contador por ventana fija, en memoria (por instancia). Nunca guarda más de `maxKeys` IPs. */
export function windowLimiter(limit = PRICE_LIMIT, windowMs = PRICE_WINDOW_MS, maxKeys = 5_000): Limiter {
  const seen = new Map<string, { start: number; count: number }>();
  return (key, now) => {
    let slot = seen.get(key);
    if (!slot || now - slot.start >= windowMs) {
      if (!slot && seen.size >= maxKeys) {
        for (const [k, v] of seen) if (now - v.start >= windowMs) seen.delete(k);
        if (seen.size >= maxKeys) seen.clear();
      }
      slot = { start: now, count: 0 };
      seen.set(key, slot);
    }
    slot.count += 1;
    const retryAfterS = Math.max(1, Math.ceil((slot.start + windowMs - now) / 1000));
    return { ok: slot.count <= limit, retryAfterS };
  };
}

/** Clave de caché: la misma consulta escrita con otras mayúsculas o espacios da la misma clave. */
export function priceCacheKey(query: { ean: string; q: string }): string {
  const params = new URLSearchParams({ ean: query.ean, q: query.q.toLowerCase() });
  return `https://cache.facturo.invalid/api/precios?${params}`;
}

/** Solo se guarda una respuesta completa: JSON con `results` y sin fuentes que fallaron. */
export function cacheableAnswer(body: string): boolean {
  try {
    const v = JSON.parse(body) as { results?: unknown; failed?: unknown };
    return Array.isArray(v.results) && Array.isArray(v.failed) && v.failed.length === 0;
  } catch {
    return false;
  }
}

export function guardPrices(handle: (request: Request) => Promise<Response>, deps: GuardDeps): (request: Request) => Promise<Response> {
  const now = deps.now ?? Date.now;
  return async (request) => {
    if (request.method !== 'GET') return deny(405, 'Solo GET.', { allow: 'GET' });
    if (!fromOurApp(request)) return deny(403, 'Esta consulta solo funciona desde la app Facturo.');
    const query = readLiveQuery(new URL(request.url).searchParams);
    if ('error' in query) return deny(400, query.error);
    const key = priceCacheKey(query);
    const cached = deps.cache ? await deps.cache.match(key).catch(() => undefined) : undefined;
    if (cached) {
      return new Response(await cached.text(), { headers: { ...SECURITY_HEADERS, 'cache-control': 'private, max-age=600', 'x-facturo-cache': 'HIT' } });
    }
    // Si el contador mismo falla, se deja pasar: los precios son una ayuda, no deben caerse por el guardián.
    const limit = await Promise.resolve()
      .then(() => deps.limiter(clientKey(request.headers), now()))
      .catch(() => ({ ok: true, retryAfterS: 0 }));
    if (!limit.ok) {
      return deny(429, 'Demasiadas consultas de precios. Espera un momento.', { 'retry-after': String(limit.retryAfterS) });
    }
    const response = await handle(request);
    if (response.status === 200 && deps.cache) {
      const body = await response.clone().text();
      if (cacheableAnswer(body)) {
        const stored = new Response(body, { headers: { 'content-type': SECURITY_HEADERS['content-type'], 'cache-control': `public, max-age=${PRICE_CACHE_S}` } });
        await deps.cache.put(key, stored).catch(() => undefined);
      }
    }
    return response;
  };
}
