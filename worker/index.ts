/**
 * Worker de Cloudflare (bloque 232). Sirve la app (los archivos de `dist`, por el binding ASSETS) y una sola ruta de
 * servidor: `GET /api/precios?ean=…&q=…`, la consulta en vivo de precios de mercado (`src/domain/livePrices.ts`).
 * Las tiendas no aceptan llamadas desde el navegador (CORS); desde aquí sí, respetando su robots.txt.
 * Aquí no va ninguna clave (el repo es público): las de los buscadores web llegan como secretos del Worker
 * (bloque 237: TAVILY_API_KEY, SERPER_API_KEY, BRAVE_SEARCH_API_KEY, SERPAPI_API_KEY; se usan en ese orden, las que
 * haya). Sin ninguna, solo se consultan las tiendas.
 */
import { createLiveHandler } from '../src/domain/livePrices';
import { webKeysFromEnv } from './webKeys';

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  TAVILY_API_KEY?: string;
  SERPER_API_KEY?: string;
  BRAVE_SEARCH_API_KEY?: string;
  SERPAPI_API_KEY?: string;
}

// Una por instancia del Worker: guarda robots.txt y las respuestas recientes en memoria.
let precios: ((request: Request) => Promise<Response>) | null = null;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/precios') {
      precios ??= createLiveHandler({ fetch: (url, init) => fetch(url, init), webKeys: webKeysFromEnv(env as unknown as Record<string, unknown>) });
      return precios(request);
    }
    if (pathname.startsWith('/api/')) return new Response('No existe.', { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
