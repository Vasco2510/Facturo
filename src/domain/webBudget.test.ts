import { describe, expect, it } from 'vitest';
import { lookupLivePrices, type LiveDeps } from './livePrices';
import {
  WEB_CAPS,
  WEB_CACHE_MS,
  WEB_EMPTY_CACHE_MS,
  limaMonth,
  memoryCounters,
  memoryWebStore,
  monthProgress,
  pacedLimit,
  takeCredit,
  webCacheKey,
  webEntryFresh,
  type WebBudget,
} from './webBudget';
import { PreciosStore, doWebStore, type DoNamespace, type DoState } from '../../worker/preciosStore';

const EAN = '7750885012345';
const Q = 'Chocolate Sublime 30 g';
// 2026-12-16 00:00 en Lima (UTC−5) = mitad del mes, más o menos.
const MID_DEC = Date.parse('2026-12-16T05:00:00.000Z');
const tavilyOk = { results: [{ title: Q, url: 'https://vivanda.com.pe/x', content: 'S/ 2.50' }] };

/** fetch falso que solo contesta a Tavily/Brave y cuenta cuántas veces se llamó a cada uno. */
function webFetch(answers: Record<string, unknown> = { 'api.tavily.com': tavilyOk }) {
  const calls: string[] = [];
  const fetch: LiveDeps['fetch'] = async (url) => {
    calls.push(url);
    const hit = Object.entries(answers).find(([k]) => url.includes(k));
    return hit ? { status: 200, text: async () => JSON.stringify(hit[1]) } : { status: 404, text: async () => '' };
  };
  return { fetch, calls, count: (k: string) => calls.filter((u) => u.includes(k)).length };
}

describe('meses de Lima y ritmo', () => {
  it('el mes es el de Lima, no el de UTC', () => {
    expect(limaMonth(Date.parse('2027-01-01T03:00:00.000Z'))).toBe('2026-12'); // 31 dic 22:00 en Lima
    expect(limaMonth(Date.parse('2027-01-01T05:00:00.000Z'))).toBe('2027-01');
  });

  it('a mitad de mes se puede haber gastado la mitad + 10 %, nunca más que el tope', () => {
    expect(monthProgress(MID_DEC)).toBeCloseTo(15 / 31, 3);
    expect(pacedLimit(1_400, MID_DEC)).toBe(Math.ceil((1_400 * 15) / 31) + 140);
    expect(pacedLimit(1_400, Date.parse('2026-12-01T05:00:00.000Z'))).toBe(140); // el día 1, solo la holgura
    expect(pacedLimit(1_400, Date.parse('2027-01-01T04:59:00.000Z'))).toBe(1_400);
  });

  it('todos los topes quedan por debajo de lo gratis', () => {
    expect(WEB_CAPS.tavily.monthly).toBeLessThan(1_500);
    expect(WEB_CAPS.brave.monthly).toBeLessThan(1_000);
    expect(WEB_CAPS.serpapi.monthly).toBeLessThan(250);
    expect(WEB_CAPS.serper.total).toBeLessThan(2_500);
  });
});

describe('takeCredit', () => {
  it('cuenta cada crédito y dice que no al llegar al ritmo del día', async () => {
    const store = memoryCounters();
    const day1 = Date.parse('2026-12-01T12:00:00.000Z');
    const limit = pacedLimit(WEB_CAPS.tavily.monthly, day1);
    let ok = 0;
    for (let i = 0; i < limit + 5; i++) if (await takeCredit(store, 'tavily', day1)) ok++;
    expect(ok).toBe(limit);
    expect(store.data.get('uso:tavily:2026-12')).toBe(limit);
  });

  it('lo no gastado se acumula, y el mes siguiente empieza de cero', async () => {
    const store = memoryCounters();
    await store.put('uso:tavily:2026-12', 1_400);
    expect(await takeCredit(store, 'tavily', Date.parse('2026-12-31T20:00:00.000Z'))).toBe(false);
    expect(await takeCredit(store, 'tavily', Date.parse('2027-01-01T12:00:00.000Z'))).toBe(true);
  });

  it('Serper: además del mes, el regalo de una sola vez', async () => {
    const store = memoryCounters();
    await store.put('uso:serper:total', WEB_CAPS.serper.total ?? 0);
    expect(await takeCredit(store, 'serper', MID_DEC)).toBe(false);
    expect(store.data.get('uso:serper:2026-12')).toBeUndefined();
  });

  it('un buscador desconocido nunca gasta', async () => {
    expect(await takeCredit(memoryCounters(), 'otro' as 'tavily', MID_DEC)).toBe(false);
  });
});

describe('caché web', () => {
  it('la misma búsqueda con otras mayúsculas o tildes usa la misma entrada', () => {
    expect(webCacheKey('Café  Altomayo 200 g')).toBe(webCacheKey('cafe altomayo 200 G'));
  });

  it('7 días con precios, 3 sin nada', () => {
    const p = { source: 'a.pe', label: 'a.pe', name: Q, priceCents: 250, regularCents: 250, offer: false, url: 'https://a.pe', match: 'web' as const };
    expect(webEntryFresh({ at: 0, prices: [p] }, WEB_CACHE_MS - 1)).toBe(true);
    expect(webEntryFresh({ at: 0, prices: [p] }, WEB_CACHE_MS)).toBe(false);
    expect(webEntryFresh({ at: 0, prices: [] }, WEB_EMPTY_CACHE_MS)).toBe(false);
  });
});

describe('búsqueda web con tope y caché', () => {
  const base = (fetch: LiveDeps['fetch'], extra: Partial<LiveDeps> = {}): LiveDeps => ({
    fetch,
    now: () => MID_DEC,
    robots: new Map(),
    stores: [],
    webKeys: { tavily: 'clave-tavily', brave: 'clave-brave' },
    ...extra,
  });

  it('la segunda vez el mismo producto sale de la caché: no gasta crédito', async () => {
    const { fetch, count } = webFetch();
    const web = memoryWebStore();
    const deps = base(fetch, { webBudget: web.budget, webCache: web.cache });
    const a = await lookupLivePrices({ ean: EAN, q: Q }, deps);
    const b = await lookupLivePrices({ ean: EAN, q: 'CHOCOLATE sublime 30 G' }, deps);
    expect(a.webVia).toBe('Tavily');
    expect(b.webVia).toBe('Tavily');
    expect(b.results.map((r) => r.priceCents)).toEqual([250]);
    expect(count('tavily')).toBe(1);
  });

  it('Tavily sin crédito este mes → Brave; los dos sin crédito → solo tiendas, sin marcar la web como caída', async () => {
    const { fetch, count } = webFetch({ 'api.search.brave.com': { web: { results: [{ title: Q, url: 'https://bodega.pe/x', description: 'S/ 2.40' }] } } });
    const allowed = new Set(['brave']);
    const budget: WebBudget = { take: async (id) => allowed.has(id) };
    const a = await lookupLivePrices({ ean: EAN, q: Q }, base(fetch, { webBudget: budget }));
    expect(count('tavily')).toBe(0);
    expect(a.webVia).toBe('Brave');
    allowed.clear();
    const b = await lookupLivePrices({ ean: EAN, q: 'Inca Kola 500 ml' }, base(fetch, { webBudget: budget }));
    expect(b.failed).toEqual([]);
    expect(b.results).toEqual([]);
    expect(count('brave')).toBe(1);
  });

  it('si el contador no responde, no se gasta (nunca se paga por un error)', async () => {
    const { fetch, calls } = webFetch();
    const budget: WebBudget = { take: () => Promise.reject(new Error('caído')) };
    const a = await lookupLivePrices({ ean: EAN, q: Q }, base(fetch, { webBudget: budget }));
    expect(calls).toEqual([]);
    expect(a.failed).toEqual([]);
  });

  it('el tope del mes se respeta en muchas consultas distintas', async () => {
    const { fetch, count } = webFetch();
    const web = memoryWebStore();
    const day1 = Date.parse('2026-12-01T12:00:00.000Z');
    const deps = base(fetch, { now: () => day1, webBudget: web.budget, webCache: web.cache, webKeys: { tavily: 'clave-tavily' } });
    for (let i = 0; i < 200; i++) await lookupLivePrices({ ean: EAN, q: `Chocolate Sublime ${i} g` }, deps);
    expect(count('tavily')).toBe(pacedLimit(WEB_CAPS.tavily.monthly, day1));
  });
});

/** Storage falso del Durable Object. */
function fakeState(): DoState & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    storage: {
      get: async <T>(k: string) => data.get(k) as T | undefined,
      put: async <T>(k: string, v: T) => void data.set(k, structuredClone(v)),
      delete: async (k: string) => data.delete(k),
    },
  };
}

describe('Durable Object PreciosStore', () => {
  const ns = (obj: PreciosStore): DoNamespace => ({
    idFromName: (n) => n,
    get: () => ({ fetch: (input, init) => obj.fetch(new Request(input, init)) }),
  });

  it('presupuesto y caché a través del objeto, igual que en memoria', async () => {
    const state = fakeState();
    const store = doWebStore(ns(new PreciosStore(state, undefined, () => MID_DEC)));
    expect(await store.budget.take('tavily', MID_DEC)).toBe(true);
    expect(state.data.get('uso:tavily:2026-12')).toBe(1);
    const entry = { at: MID_DEC, prices: [], via: 'Tavily' };
    await store.cache.put(webCacheKey(Q), entry);
    expect(await store.cache.get(webCacheKey(Q))).toEqual(entry);
  });

  it('borra la entrada vencida al leerla', async () => {
    const state = fakeState();
    let now = MID_DEC;
    const store = doWebStore(ns(new PreciosStore(state, undefined, () => now)));
    await store.cache.put(webCacheKey(Q), { at: MID_DEC, prices: [] });
    now += WEB_EMPTY_CACHE_MS;
    expect(await store.cache.get(webCacheKey(Q))).toBeUndefined();
    expect(state.data.size).toBe(0);
  });

  it('rechaza buscadores desconocidos, claves raras y entradas enormes', async () => {
    const obj = new PreciosStore(fakeState(), undefined, () => MID_DEC);
    expect((await obj.fetch(new Request('https://precios.do/credito?id=google', { method: 'POST' }))).status).toBe(400);
    expect((await obj.fetch(new Request('https://precios.do/web?k=uso:tavily:2026-12'))).status).toBe(404);
    const big = JSON.stringify({ at: 1, prices: ['x'.repeat(20_000)] });
    expect((await obj.fetch(new Request(`https://precios.do/web?k=${encodeURIComponent('web:x')}`, { method: 'PUT', body: big }))).status).toBe(413);
  });

  it('si el objeto no responde: sin crédito', async () => {
    const down: DoNamespace = { idFromName: (n) => n, get: () => ({ fetch: async () => new Response('', { status: 500 }) }) };
    expect(await doWebStore(down).budget.take('tavily', MID_DEC)).toBe(false);
  });
});
