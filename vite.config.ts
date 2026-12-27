import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { PUBLIC_PRECACHE, SW_FILE, precacheList, serviceWorkerSource } from './src/pwa/serviceWorker';
import { guardPrices, windowLimiter } from './src/domain/apiGuard';
import { LIVE_LIMITS, liveCartApi, memoryLiveStore } from './src/domain/liveCart';
import { YAPE_LIMITS, memoryYapeStore, yapeInboxApi } from './src/domain/yapeInbox';
import { createLiveHandler } from './src/domain/livePrices';
import { memoryWebStore } from './src/domain/webBudget';
import type { WebKeys } from './src/domain/webSearch';
import { webKeysFromEnv } from './worker/webKeys';
import { budgetProblems, budgetSummary, initialLoad, type BuiltFile } from './src/domain/bundleBudget';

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

/** Bloque 214: mide la carga inicial (src/domain/bundleBudget.ts) y hace fallar el build si pasa el tope. */
function bundleBudget(): Plugin {
  const bytes = (x: string | Uint8Array) => (typeof x === 'string' ? new TextEncoder().encode(x).length : x.length);
  return {
    name: 'facturo-bundle-budget',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files: BuiltFile[] = Object.values(bundle).map((f) => f.type === 'chunk'
        ? { fileName: f.fileName, kind: 'chunk', bytes: bytes(f.code), isEntry: f.isEntry, imports: f.imports, css: [...(f.viteMetadata?.importedCss ?? [])] }
        : { fileName: f.fileName, kind: 'asset', bytes: bytes(f.source) });
      const load = initialLoad(files);
      const problems = budgetProblems(load);
      if (problems.length) this.error(`Presupuesto de tamaño superado (bloque 214):\n- ${problems.join('\n- ')}\nAchica la carga (import() dinámico) o sube INITIAL_BUDGET con el motivo en PROGRESS.`);
      this.info(budgetSummary(load));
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
  // Igual que el Worker (bloque 238): solo desde la app y con límite por IP; sin caché compartida en desarrollo.
  // Bloque 239: en la PC el tope de créditos y la caché web viven en memoria (se reinician con el servidor).
  const web = memoryWebStore();
  const live = createLiveHandler({ fetch: (url, init) => fetch(url, init), webKeys, webBudget: web.budget, webCache: web.cache });
  const handle = guardPrices(live, { limiter: windowLimiter() });
  type Req = { url?: string; method?: string; headers?: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } };
  type Res = { statusCode: number; setHeader(k: string, v: string): void; end(body: string): void };
  const middleware = (req: Req, res: Res, next: () => void) => {
    if (!req.url?.startsWith('/api/precios')) return next();
    void (async () => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers ?? {})) if (typeof v === 'string') headers.set(k, v);
      headers.set('cf-connecting-ip', req.socket?.remoteAddress ?? 'local');
      const host = headers.get('host') ?? 'localhost';
      const r = await handle(new Request(new URL(req.url ?? '/', `http://${host}`), { method: req.method ?? 'GET', headers }));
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

/** Bloque 255: `/api/vivo` (carrito en vivo) en desarrollo y en `vite preview`, con el carrito en memoria. */
function liveCartDevApi(): Plugin {
  const handle = liveCartApi({
    store: memoryLiveStore(),
    limiters: { create: windowLimiter(LIVE_LIMITS.create), write: windowLimiter(LIVE_LIMITS.write), read: windowLimiter(LIVE_LIMITS.read) },
  });
  // Bloque 267: el buzón de yapeos, en memoria en el servidor de desarrollo.
  const yape = yapeInboxApi({ store: memoryYapeStore(), limiters: { create: windowLimiter(YAPE_LIMITS.create), post: windowLimiter(YAPE_LIMITS.post), read: windowLimiter(YAPE_LIMITS.read) } });
  type Req = { url?: string; method?: string; headers?: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string }; on(ev: string, cb: (c?: unknown) => void): void };
  type Res = { statusCode: number; setHeader(k: string, v: string): void; end(body: string): void };
  const readBody = (req: Req) =>
    new Promise<string>((resolve) => {
      let body = '';
      req.on('data', (c) => (body += String(c)));
      req.on('end', () => resolve(body));
    });
  const middleware = (req: Req, res: Res, next: () => void) => {
    const isYape = !!req.url?.startsWith('/api/yapeos');
    if (!req.url?.startsWith('/api/vivo') && !isYape) return next();
    void (async () => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers ?? {})) if (typeof v === 'string') headers.set(k, v);
      headers.set('cf-connecting-ip', req.socket?.remoteAddress ?? 'local');
      const method = req.method ?? 'GET';
      const body = method === 'GET' || method === 'HEAD' ? undefined : await readBody(req);
      const r = await (isYape ? yape : handle)(new Request(new URL(req.url ?? '/', `http://${headers.get('host') ?? 'localhost'}`), { method, headers, body }));
      res.statusCode = r.status;
      r.headers.forEach((v, k) => res.setHeader(k, v));
      res.end(await r.text());
    })().catch(() => {
      res.statusCode = 500;
      res.end('{"error":"Falló el carrito en vivo."}');
    });
  };
  return {
    name: 'facturo-vivo',
    configureServer: (server) => void server.middlewares.use((req, res, next) => middleware(req as unknown as Req, res as unknown as Res, next)),
    configurePreviewServer: (server) => void server.middlewares.use((req, res, next) => middleware(req as unknown as Req, res as unknown as Res, next)),
  };
}

// `npm run dev:phone` sirve por HTTPS en la red local: la cámara del celular solo funciona con HTTPS.
export default defineConfig(({ mode }) => ({
  // Alias `@/` → `src/` (bloque 200, convención de shadcn/ui); `/src/` es la raíz del proyecto para Vite y Vitest.
  resolve: { alias: [{ find: /^@\//, replacement: '/src/' }] },
  plugins: [react(), tailwindcss(), offlineServiceWorker(), bundleBudget(), livePricesApi(webKeysFromEnv(loadEnv(mode, '.', ['TAVILY_', 'SERPER_', 'BRAVE_', 'SERPAPI_']))), liveCartDevApi(), ...(mode === 'phone' ? [basicSsl()] : [])],
  // Las pruebas nunca hablan con la nube real aunque `.env.local` diga VITE_BACKEND=supabase: usan siempre el backend
  // local (los de la nube se prueban con bases falsas; el proyecto real solo con `npm run smoke:supabase`).
  test: { environment: 'node', env: { VITE_BACKEND: 'local' } },
}));
