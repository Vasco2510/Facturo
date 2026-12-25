/**
 * Worker de Cloudflare (bloque 232). Sirve la app (los archivos de `dist`, por el binding ASSETS) y una sola ruta de
 * servidor: `GET /api/precios?ean=…&q=…`, la consulta en vivo de precios de mercado (`src/domain/livePrices.ts`).
 * Las tiendas no aceptan llamadas desde el navegador (CORS); desde aquí sí, respetando su robots.txt.
 * Aquí no va ninguna clave (el repo es público): las de los buscadores web llegan como secretos del Worker
 * (bloque 237: TAVILY_API_KEY, SERPER_API_KEY, BRAVE_SEARCH_API_KEY, SERPAPI_API_KEY; se usan en ese orden, las que
 * haya). Sin ninguna, solo se consultan las tiendas.
 * Bloque 238: la ruta pasa por `guardPrices` (solo desde la app, caché compartida de 24 h, límite por IP con el
 * binding `PRECIOS_LIMIT` de wrangler.jsonc; sin él, un contador en memoria).
 */
import { guardPrices, windowLimiter, type Limiter, type ResponseCache } from '../src/domain/apiGuard';
import { createLiveHandler } from '../src/domain/livePrices';
import { webKeysFromEnv } from './webKeys';

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  TAVILY_API_KEY?: string;
  SERPER_API_KEY?: string;
  BRAVE_SEARCH_API_KEY?: string;
  SERPAPI_API_KEY?: string;
  /** Rate limiting de Cloudflare (wrangler.jsonc › ratelimits). */
  PRECIOS_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

const memoryLimiter = windowLimiter();

function limiterFor(env: Env): Limiter {
  const binding = env.PRECIOS_LIMIT;
  if (!binding) return memoryLimiter;
  return async (key, now) => {
    try {
      const { success } = await binding.limit({ key });
      return { ok: success, retryAfterS: 60 };
    } catch {
      return memoryLimiter(key, now);
    }
  };
}

/** `caches.default` de Cloudflare (compartida por todas las instancias del mismo centro de datos). */
function edgeCache(): ResponseCache | undefined {
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  if (!cache) return undefined;
  return {
    match: (key) => cache.match(key),
    put: (key, response) => cache.put(key, response),
  };
}

// Una por instancia del Worker: guarda robots.txt y las respuestas recientes en memoria.
let precios: ((request: Request) => Promise<Response>) | null = null;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/precios') {
      precios ??= createLiveHandler({ fetch: (url, init) => fetch(url, init), webKeys: webKeysFromEnv(env as unknown as Record<string, unknown>) });
      const handle = precios;
      return guardPrices(handle, { limiter: limiterFor(env), cache: edgeCache() })(request);
    }
    if (pathname.startsWith('/api/')) return new Response('No existe.', { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
