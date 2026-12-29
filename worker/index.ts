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
import { LIVE_LIMITS, liveCartApi, type LiveApiDeps } from '../src/domain/liveCart';
import { createLiveHandler } from '../src/domain/livePrices';
import { memoryWebStore } from '../src/domain/webBudget';
import { doLiveStore, liveSocketRoute } from './liveCartStore';
import { YAPE_LIMITS, yapeInboxApi, type YapeApiDeps } from '../src/domain/yapeInbox';
import { doYapeStore } from './yapeStore';
import { doWebStore, type DoNamespace } from './preciosStore';
import { webKeysFromEnv } from './webKeys';

// Cloudflare busca la clase del Durable Object entre lo que exporta este módulo (wrangler.jsonc › durable_objects).
export { PreciosStore } from './preciosStore';
export { LiveCartStore } from './liveCartStore';
export { YapeInboxStoreDo } from './yapeStore';

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  TAVILY_API_KEY?: string;
  SERPER_API_KEY?: string;
  BRAVE_SEARCH_API_KEY?: string;
  SERPAPI_API_KEY?: string;
  /** Rate limiting de Cloudflare (wrangler.jsonc › ratelimits). */
  PRECIOS_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  /** Bloque 239: créditos de los buscadores y caché web de 7 días (wrangler.jsonc › durable_objects). */
  PRECIOS_DB?: DoNamespace;
  /** Bloque 255: un objeto por carrito en vivo (wrangler.jsonc › durable_objects). */
  VIVO_DB?: DoNamespace;
  /** Bloque 267: un objeto por buzón de yapeos (wrangler.jsonc › durable_objects). */
  YAPE_DB?: DoNamespace;
}

const memoryLimiter = windowLimiter();

function pricesHandler(env: Env): (request: Request) => Promise<Response> {
  // Sin el Durable Object (no debería pasar) el tope se cuenta en memoria: más débil, pero nunca sin tope.
  const web = env.PRECIOS_DB ? doWebStore(env.PRECIOS_DB) : memoryWebStore();
  return createLiveHandler({
    fetch: (url, init) => fetch(url, init),
    webKeys: webKeysFromEnv(env as unknown as Record<string, unknown>),
    webBudget: web.budget,
    webCache: web.cache,
  });
}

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

// Bloque 255: límites del carrito en vivo, por IP y por instancia (en memoria: cada objeto ya es uno por carrito).
const liveLimiters: LiveApiDeps['limiters'] = {
  create: windowLimiter(LIVE_LIMITS.create),
  write: windowLimiter(LIVE_LIMITS.write),
  read: windowLimiter(LIVE_LIMITS.read),
};

// Bloque 267: límites del buzón de yapeos, por IP y por instancia.
const yapeLimiters: YapeApiDeps['limiters'] = {
  create: windowLimiter(YAPE_LIMITS.create),
  post: windowLimiter(YAPE_LIMITS.post),
  read: windowLimiter(YAPE_LIMITS.read),
};

// Una por instancia del Worker: guarda robots.txt y las respuestas recientes en memoria.
let precios: ((request: Request) => Promise<Response>) | null = null;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/precios') {
      precios ??= pricesHandler(env);
      const handle = precios;
      return guardPrices(handle, { limiter: limiterFor(env), cache: edgeCache() })(request);
    }
    if (pathname === '/api/vivo' || pathname.startsWith('/api/vivo/')) {
      if (!env.VIVO_DB) return new Response('{"error":"El carrito en vivo no está disponible."}', { status: 503 });
      // Bloque 260: el WebSocket del celular del cliente va directo al objeto del carrito.
      const socket = await liveSocketRoute(request, env.VIVO_DB, liveLimiters.read);
      if (socket) return socket;
      return liveCartApi({ store: doLiveStore(env.VIVO_DB), limiters: liveLimiters })(request);
    }
    if (pathname === '/api/yapeos' || pathname.startsWith('/api/yapeos/')) {
      if (!env.YAPE_DB) return new Response('{"error":"El buzón de yapeos no está disponible."}', { status: 503 });
      return yapeInboxApi({ store: doYapeStore(env.YAPE_DB), limiters: yapeLimiters })(request);
    }
    if (pathname.startsWith('/api/')) return new Response('No existe.', { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
