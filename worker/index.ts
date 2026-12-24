/**
 * Worker de Cloudflare (bloque 232). Sirve la app (los archivos de `dist`, por el binding ASSETS) y una sola ruta de
 * servidor: `GET /api/precios?ean=…&q=…`, la consulta en vivo de precios de mercado (`src/domain/livePrices.ts`).
 * Las tiendas no aceptan llamadas desde el navegador (CORS); desde aquí sí, respetando su robots.txt.
 * Aquí no va ninguna clave (el repo es público): la del buscador web llega como secreto del Worker,
 * `BRAVE_SEARCH_API_KEY` (bloque 235); sin ella solo se consultan las tiendas.
 */
import { createLiveHandler } from '../src/domain/livePrices';

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  BRAVE_SEARCH_API_KEY?: string;
}

// Una por instancia del Worker: guarda robots.txt y las respuestas recientes en memoria.
let precios: ((request: Request) => Promise<Response>) | null = null;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/precios') {
      precios ??= createLiveHandler({ fetch: (url, init) => fetch(url, init), webKey: env.BRAVE_SEARCH_API_KEY || undefined });
      return precios(request);
    }
    if (pathname.startsWith('/api/')) return new Response('No existe.', { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
