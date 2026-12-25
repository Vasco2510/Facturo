import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { PUBLIC_PRECACHE, SW_FILE, precacheList, serviceWorkerSource } from './src/pwa/serviceWorker';
import { createLiveHandler } from './src/domain/livePrices';
import type { WebKeys } from './src/domain/webSearch';
import { webKeysFromEnv } from './worker/webKeys';

/** Genera dist/sw.js con la lista de archivos del build (ver src/pwa/serviceWorker.ts). */
function offlineServiceWorker(): Plugin {
  let base = '/';
  return {
    name: 'pos-offline-sw',
    apply: 'build',
    configResolved(c) {
      base = c.base;
    },
    generateBundle(_opts, bundle) {
      const files = precacheList([...Object.keys(bundle), ...PUBLIC_PRECACHE], base);
      this.emitFile({ type: 'asset', fileName: SW_FILE, source: serviceWorkerSource(files, base) });
    },
  };
}

/**
 * `/api/precios` en desarrollo y en `vite preview` (bloque 232): el mismo manejador que el Worker de Cloudflare, para
 * que la consulta de precios de mercado funcione igual en la PC y en el celular. Las claves de los buscadores web se leen
 * de `.env.local` (TAVILY_API_KEY, SERPER_API_KEY, BRAVE_SEARCH_API_KEY, SERPAPI_API_KEY; sin prefijo VITE_: nunca llegan
 * al navegador).
 */
function livePricesApi(webKeys: WebKeys): Plugin {
  const handle = createLiveHandler({ fetch: (url, init) => fetch(url, init), webKeys });
  type Req = { url?: string; method?: string };
  type Res = { statusCode: number; setHeader(k: string, v: string): void; end(body: string): void };
  const middleware = (req: Req, res: Res, next: () => void) => {
    if (!req.url?.startsWith('/api/precios')) return next();
    void (async () => {
      const r = await handle(new Request(new URL(req.url ?? '/', 'http://localhost'), { method: req.method ?? 'GET' }));
      res.statusCode = r.status;
      r.headers.forEach((v, k) => res.setHeader(k, v));
      res.end(await r.text());
    })().catch(() => {
      res.statusCode = 500;
      res.end('{"error":"Falló la consulta de precios."}');
    });
  };
  return {
    name: 'facturo-precios',
    configureServer: (server) => void server.middlewares.use((req, res, next) => middleware(req as unknown as Req, res as unknown as Res, next)),
    configurePreviewServer: (server) => void server.middlewares.use((req, res, next) => middleware(req as unknown as Req, res as unknown as Res, next)),
  };
}

// `npm run dev:phone` sirve por HTTPS en la red local: la cámara del celular solo funciona con HTTPS.
export default defineConfig(({ mode }) => ({
  plugins: [react(), offlineServiceWorker(), livePricesApi(webKeysFromEnv(loadEnv(mode, '.', ['TAVILY_', 'SERPER_', 'BRAVE_', 'SERPAPI_']))), ...(mode === 'phone' ? [basicSsl()] : [])],
  // Las pruebas nunca hablan con la nube real aunque `.env.local` diga VITE_BACKEND=supabase: usan siempre el backend
  // local (los de la nube se prueban con bases falsas; el proyecto real solo con `npm run smoke:supabase`).
  test: { environment: 'node', env: { VITE_BACKEND: 'local' } },
}));
