import { describe, expect, it } from 'vitest';
import { buildVersion, precacheList, serviceWorkerSource } from './serviceWorker';

type Handler = (e: any) => void;

/** Ejecuta el service worker generado con un navegador de mentira: cachés en memoria y red controlable. */
function runWorker(files: string[], online: () => boolean) {
  const handlers: Record<string, Handler> = {};
  const stores = new Map<string, Map<string, Response>>();
  const key = (r: Request | string) => (typeof r === 'string' ? new URL(r, 'https://caja.test').href : r.url);
  const cacheApi = (m: Map<string, Response>) => ({
    match: async (r: Request | string) => m.get(key(r))?.clone(),
    put: async (r: Request | string, res: Response) => void m.set(key(r), res),
    addAll: async (list: string[]) => list.forEach((u) => m.set(key(u), new Response('archivo ' + u))),
  });
  const caches = {
    open: async (name: string) => cacheApi(stores.get(name) ?? (stores.set(name, new Map()), stores.get(name)!)),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  let skipped = false;
  const self = {
    location: { origin: 'https://caja.test' },
    addEventListener: (t: string, h: Handler) => (handlers[t] = h),
    skipWaiting: () => (skipped = true),
    clients: { claim: async () => undefined },
  };
  const fetchFn = async (r: Request) => {
    if (!online()) throw new TypeError('sin red');
    const res = new Response('red ' + new URL(r.url).pathname);
    Object.defineProperty(res, 'type', { value: 'basic' });
    return res;
  };
  new Function('self', 'caches', 'fetch', serviceWorkerSource(files))(self, caches, fetchFn);
  const lifecycle = async (t: string) => {
    let p: Promise<unknown> = Promise.resolve();
    handlers[t]({ waitUntil: (x: Promise<unknown>) => (p = x) });
    await p;
  };
  const request = async (url: string, mode: RequestMode = 'no-cors', method = 'GET') => {
    let res: Promise<Response> | undefined;
    const req = { url: 'https://caja.test' + url, mode, method } as Request;
    handlers.fetch({ request: req, respondWith: (r: Promise<Response>) => (res = r) });
    return res ? (await res).text() : 'sin tocar';
  };
  return { stores, lifecycle, request, message: (d: unknown) => handlers.message({ data: d }), skipped: () => skipped };
}

describe('service worker sin conexión', () => {
  const files = precacheList(['assets/index-abc.js', 'assets/index-abc.css', 'index.html', 'app.js.map', 'sw.js']);

  it('guarda el build sin mapas ni el propio sw, y la versión depende de los archivos', () => {
    expect(files).toEqual(['/', '/assets/index-abc.css', '/assets/index-abc.js', '/index.html']);
    expect(buildVersion(files)).toBe(buildVersion([...files]));
    expect(buildVersion(files)).not.toBe(buildVersion([...files, '/assets/otro.js']));
  });

  it('sin internet abre la app desde la caché y sirve los archivos guardados', async () => {
    let online = true;
    const sw = runWorker(files, () => online);
    await sw.lifecycle('install');
    await sw.lifecycle('activate');
    expect(await sw.request('/', 'navigate')).toBe('red /');
    online = false;
    expect(await sw.request('/historial', 'navigate')).toBe('archivo /index.html');
    expect(await sw.request('/assets/index-abc.js')).toBe('archivo /assets/index-abc.js');
  });

  it('no toca otros orígenes ni envíos, borra cachés viejas y espera el permiso para actualizar', async () => {
    const sw = runWorker(files, () => true);
    sw.stores.set('pos-app-viejo', new Map());
    sw.stores.set('otra-app', new Map());
    await sw.lifecycle('install');
    await sw.lifecycle('activate');
    expect([...sw.stores.keys()].sort()).toEqual(['otra-app', 'pos-app-' + buildVersion(files)]);
    expect(await sw.request('/api', 'cors', 'POST')).toBe('sin tocar');
    expect(sw.skipped()).toBe(false);
    sw.message('SKIP_WAITING');
    expect(sw.skipped()).toBe(true);
  });

  it('bloque 255: las rutas /api/ (precios y carrito en vivo) nunca se sirven de la caché', async () => {
    const sw = runWorker(files, () => true);
    await sw.lifecycle('install');
    expect(await sw.request('/api/vivo/abcdefghijklmnopqrstuv?v=0', 'cors')).toBe('sin tocar');
    expect(await sw.request('/api/precios?ean=775', 'cors')).toBe('sin tocar');
    expect([...sw.stores.values()].some((m) => [...m.keys()].some((k) => k.includes('/api/')))).toBe(false);
  });

  it('lo que no estaba guardado se pide a la red y queda guardado', async () => {
    let online = true;
    const sw = runWorker(files, () => online);
    await sw.lifecycle('install');
    expect(await sw.request('/assets/lazy.js')).toBe('red /assets/lazy.js');
    online = false;
    expect(await sw.request('/assets/lazy.js')).toBe('red /assets/lazy.js');
  });
});
