import { describe, expect, it } from 'vitest';
import {
  LIVE_TIMEOUT_MS,
  createLiveHandler,
  liveQueryText,
  liveRange,
  liveSummaryText,
  lookupLivePrices,
  parseVtexByName,
  dropWebOutliers,
  pricesFromWebItems,
  solesIn,
  variantClash,
  readLiveAnswer,
  readLiveQuery,
  vtexTextPath,
  type LiveDeps,
} from './livePrices';
import { MARKET_AGENT } from './marketPrices';

const AT = '2026-12-24T15:00:00.000Z';
const NOW = Date.parse(AT);
const EAN = '7750885012345';
const nb = (s: string) => s.replace(/S\/ /g, 'S/\u00a0');

const vtexItem = (name: string, ean: string, price: number, list = price, link = 'https://www.plazavea.com.pe/x/p') => ({
  productName: name,
  brand: 'SUBLIME',
  link,
  items: [{ ean, nameComplete: name, sellers: [{ commertialOffer: { Price: price, ListPrice: list, AvailableQuantity: 3 } }] }],
});
const tottusBody = (name: string, price: string) => ({
  data: { results: [{ displayName: name, brand: 'Sublime', url: 'https://www.tottus.com.pe/tottus-pe/articulo/1/x', prices: [{ type: 'internetPrice', price: [price] }] }] },
});

/** Un `fetch` falso: cada URL (sin el dominio de la tienda) tiene su respuesta; cuenta las llamadas. */
function fakeFetch(routes: Record<string, unknown>, opts: { slow?: string[]; down?: string[] } = {}) {
  const calls: { url: string; agent: string }[] = [];
  const fetch: LiveDeps['fetch'] = (url, init) => {
    calls.push({ url, agent: init.headers['user-agent'] });
    const host = new URL(url).host;
    if (opts.down?.some((d) => host.includes(d))) return Promise.reject(new Error('sin red'));
    if (opts.slow?.some((d) => host.includes(d))) {
      return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('abortado'))));
    }
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (url.endsWith('/robots.txt')) return Promise.resolve({ status: 200, text: async () => 'User-agent: *\nDisallow: /checkout' });
    if (!key) return Promise.resolve({ status: 200, text: async () => '[]' });
    return Promise.resolve({ status: 200, text: async () => JSON.stringify(routes[key]) });
  };
  return { fetch, calls };
}

describe('consulta en vivo: lo que se pide (bloque 232)', () => {
  it('exige un EAN real y limpia el texto', () => {
    expect(readLiveQuery(new URLSearchParams('ean=2000000000015'))).toHaveProperty('error');
    expect(readLiveQuery(new URLSearchParams('ean=abc'))).toHaveProperty('error');
    expect(readLiveQuery(new URLSearchParams(`ean=${EAN}&q=  Chocolate   Sublime  30 g `))).toEqual({ ean: EAN, q: 'Chocolate Sublime 30 g' });
    expect(readLiveQuery(new URLSearchParams(`ean=${EAN}&q=12`))).toEqual({ ean: EAN, q: '' });
    expect((readLiveQuery(new URLSearchParams(`ean=${EAN}&q=${'a'.repeat(300)}`)) as { q: string }).q.length).toBe(120);
  });

  it('arma «nombre marca presentación» sin repetir', () => {
    expect(liveQueryText({ name: 'Chocolate', brand: 'Sublime', content: '30 g' })).toBe('Chocolate Sublime 30 g');
    expect(liveQueryText({ name: 'Chocolate Sublime 30g', brand: 'Sublime', content: '30 g' })).toBe('Chocolate Sublime 30g');
    expect(vtexTextPath('Chocolate Sublime 30 g')).toBe('/api/catalog_system/pub/products/search/?ft=Chocolate%20Sublime%2030%20g&_from=0&_to=9');
  });

  it('por nombre en VTEX: el más parecido con la misma presentación', () => {
    const json = [vtexItem('Chocolate SUBLIME Clásico Paquete 72g', '7750885000001', 5.2), vtexItem('Chocolate SUBLIME Clásico 30g', '7750885000002', 2.1)];
    const got = parseVtexByName(json, 'plazavea', 'Chocolate Sublime 30 g', EAN, AT);
    expect(got).toMatchObject({ priceCents: 210, match: 'nombre', barcode: EAN });
    expect(parseVtexByName(json, 'plazavea', 'Galleta Oreo 36 g', EAN, AT)).toBeNull();
  });

  it('una variante (sin azúcar, con almendras) no es el mismo producto', () => {
    expect(variantClash('Inca Kola 500 ml', 'Gaseosa INCA KOLA sin Azúcar Botella 500ml')).toBe(true);
    expect(variantClash('Inca Kola sin azúcar 500 ml', 'Gaseosa INCA KOLA sin Azúcar Botella 500ml')).toBe(false);
    expect(variantClash('Inca Kola 500 ml', 'Gaseosa Inca Kola Botella 500 mL')).toBe(false);
    const json = [vtexItem('Chocolate con Leche y Almendras Sublime Tableta 100g', '7750885000003', 9.9), vtexItem('Chocolate SUBLIME Clásico Tableta 100g', '7750885000004', 10)];
    expect(parseVtexByName(json, 'wong', 'Chocolate Sublime Clásico 100g', EAN, AT)?.priceCents).toBe(1000);
  });
});

describe('consulta en vivo: las tiendas', () => {
  const routes = {
    'www.plazavea.com.pe/api/catalog_system/pub/products/search?fq=alternateIds_Ean': [vtexItem('Chocolate SUBLIME Clásico 30g', EAN, 2.1)],
    'metro.pe/api/catalog_system/pub/products/search/?ft=': [vtexItem('Chocolate SUBLIME Clásico 30g', '7750885000002', 2.3, 2.5, 'https://www.metro.pe/x/p')],
    'tottus.com.pe/s/browse': tottusBody('Chocolate Sublime Clásico 30 g', '2.30'),
  };

  it('todas a la vez, del más barato al más caro, y se identifica', async () => {
    const { fetch, calls } = fakeFetch(routes);
    const a = await lookupLivePrices({ ean: EAN, q: 'Chocolate Sublime 30 g' }, { fetch, now: () => NOW, robots: new Map() });
    expect(a.results.map((r) => [r.source, r.priceCents, r.match])).toEqual([['plazavea', 210, 'codigo'], ['metro', 230, 'nombre'], ['tottus', 230, 'nombre']]);
    expect(a.notFound).toEqual(['Wong', 'Makro']);
    expect(a.web).toBe(false);
    expect(a.failed).toEqual([]);
    expect(calls.every((c) => c.agent === MARKET_AGENT)).toBe(true);
    // Plaza Vea lo tuvo por código: no busca además por nombre.
    expect(calls.some((c) => c.url.includes('www.plazavea') && c.url.includes('ft='))).toBe(false);
    expect(liveSummaryText(a, 'Chocolate Sublime 30 g')).toBe(nb('Chocolate Sublime 30 g — Plaza Vea S/ 2.10 · Metro S/ 2.30 (oferta) · Tottus S/ 2.30'));
    expect(liveRange(a.results)).toEqual({ min: 210, max: 230, avg: 223 });
  });

  it('sin nombre solo busca por código (Tottus no se consulta)', async () => {
    const { fetch, calls } = fakeFetch(routes);
    const a = await lookupLivePrices({ ean: EAN, q: '' }, { fetch, now: () => NOW, robots: new Map() });
    expect(a.results.map((r) => r.source)).toEqual(['plazavea']);
    expect(calls.some((c) => c.url.includes('tottus') && !c.url.endsWith('robots.txt'))).toBe(false);
  });

  it('una tienda lenta o caída no frena a las demás', async () => {
    const { fetch } = fakeFetch(routes, { slow: ['metro'], down: ['wong'] });
    const t0 = Date.now();
    const a = await lookupLivePrices({ ean: EAN, q: 'Chocolate Sublime 30 g' }, { fetch, timeoutMs: 60, robots: new Map() });
    expect(Date.now() - t0).toBeLessThan(LIVE_TIMEOUT_MS);
    expect(a.failed.sort()).toEqual(['Metro', 'Wong']);
    expect(a.results.map((r) => r.source)).toEqual(['plazavea', 'tottus']);
  });

  it('respeta robots.txt: si prohíbe la búsqueda, no la pide', async () => {
    const { fetch: base, calls } = fakeFetch(routes);
    const fetch: LiveDeps['fetch'] = (url, init) =>
      url.endsWith('/robots.txt') && url.includes('www.plazavea') ? Promise.resolve({ status: 200, text: async () => 'User-agent: *\nDisallow: /api/' }) : base(url, init);
    const a = await lookupLivePrices({ ean: EAN, q: '' }, { fetch, now: () => NOW, robots: new Map() });
    expect(a.notFound).toContain('Plaza Vea');
    expect(calls.some((c) => c.url.includes('www.plazavea.com.pe/api'))).toBe(false);
  });

  it('el manejador valida, responde JSON y reusa lo ya consultado', async () => {
    const { fetch, calls } = fakeFetch(routes);
    const handle = createLiveHandler({ fetch, now: () => NOW });
    expect((await handle(new Request('https://x.dev/api/precios?ean=123'))).status).toBe(400);
    expect((await handle(new Request(`https://x.dev/api/precios?ean=${EAN}`, { method: 'POST' }))).status).toBe(405);
    const r1 = await handle(new Request(`https://x.dev/api/precios?ean=${EAN}&q=Chocolate%20Sublime%2030%20g`));
    expect(r1.headers.get('content-type')).toContain('application/json');
    const body = readLiveAnswer(await r1.json());
    expect(body?.results).toHaveLength(3);
    const n = calls.length;
    await handle(new Request(`https://x.dev/api/precios?ean=${EAN}&q=chocolate%20sublime%2030%20g`));
    expect(calls.length).toBe(n);
    // robots.txt se lee una vez por tienda.
    expect(calls.filter((c) => c.url.endsWith('robots.txt'))).toHaveLength(5);
  });
});

describe('consulta en vivo: lo que recibe la app', () => {
  it('descarta lo que no se entiende', () => {
    expect(readLiveAnswer(null)).toBeNull();
    expect(readLiveAnswer({ ean: EAN })).toBeNull();
    const ok = { source: 'wong', label: 'Wong', name: 'Chocolate', priceCents: 240, regularCents: 240, offer: false, url: 'https://www.wong.pe/x/p', match: 'codigo' };
    const a = readLiveAnswer({ ean: EAN, at: AT, query: 'x', results: [ok, { ...ok, url: 'javascript:alert(1)' }, { ...ok, priceCents: -1 }], notFound: ['Tottus', 3], failed: [], web: true });
    expect(a?.results).toHaveLength(2);
    expect(a?.results.every((r) => r.url === '' || r.url.startsWith('https://'))).toBe(true);
    expect(a?.notFound).toEqual(['Tottus']);
    expect(a?.web).toBe(true);
  });

  it('los textos cuando no hay nada', () => {
    expect(liveSummaryText({ ean: EAN, query: '', at: AT, results: [], web: false, notFound: ['Wong'], failed: [] }, 'X')).toBe('X — no lo encontramos en las tiendas.');
    const base = { ean: EAN, query: '', at: AT, results: [], web: true };
    expect(liveSummaryText({ ...base, notFound: ['plazavea'], failed: [] }, 'Chocolate')).toContain('no lo encontramos');
    expect(liveSummaryText({ ...base, notFound: [], failed: ['plazavea', 'metro'] }, 'Chocolate')).toContain('no respondieron');
    expect(liveRange([])).toBeNull();
  });
});

describe('consulta en vivo: la web (bloques 235 y 237)', () => {
  const braveJson = (results: { title: string; url: string; description?: string; extra_snippets?: string[] }[]) => ({ web: { results } });
  const item = (title: string, url: string, ...text: string[]) => ({ title, url, text });
  const Q = 'Chocolate Sublime 30 g';

  it('lee precios en soles, no por kilo ni por litro', () => {
    expect(solesIn('Oferta S/ 2.30 c/u')).toBe(230);
    expect(solesIn('S/.2,30')).toBe(230);
    expect(solesIn('S/ 12')).toBe(1200);
    expect(solesIn('PEN 4.50')).toBe(450);
    expect(solesIn('USD 2.30')).toBeNull();
    expect(solesIn('S/ 12.90 x kg')).toBeNull();
    expect(solesIn('S/ 3.50/L · S/ 1.75 la botella')).toBe(175);
  });

  it('un sitio por dominio, con precio, del mismo producto y sin repetir las tiendas directas', () => {
    const got = pricesFromWebItems([
      item('Chocolate Sublime Clásico 30 g - Vivanda', 'https://www.vivanda.com.pe/sublime/p', 'Precio S/ 2.50'),
      item('Chocolate Sublime 30g', 'https://www.vivanda.com.pe/otro', 'S/ 2.40'),
      item('Chocolate Sublime 30 g | Plaza Vea', 'https://www.plazavea.com.pe/x/p', 'S/ 2.10'),
      item('Chocolate Sublime 30 g', 'https://www.makro.plazavea.com.pe/x/p', 'S/ 2.00'),
      item('Chocolate Sublime Almendras 30 g', 'https://bodega.pe/a', 'S/ 3.00'),
      item('Chocolate Sublime 72 g', 'https://bodega.pe/b', 'S/ 5.00'),
      item('Chocolate Sublime 30 g', 'https://sinprecio.pe/c', 'Rico chocolate'),
      item('Chocolate <b>Sublime</b> 30 g', 'https://otra.pe/d', 'Ahora a S/ 2.20'),
      item('Chocolate Sublime 30 g', 'http://inseguro.pe/e', 'S/ 1.00'),
      item('Chocolate Sublime 30 g', 'javascript:alert(1)', 'S/ 1.00'),
    ], Q);
    expect(got.map((r) => [r.label, r.priceCents, r.name])).toEqual([['vivanda.com.pe', 250, 'Chocolate Sublime Clásico 30 g - Vivanda'], ['otra.pe', 220, 'Chocolate Sublime 30 g']]);
  });

  it('precios raros de la web no mueven el promedio', () => {
    const shop = (p: number) => ({ source: 'plazavea', label: 'Plaza Vea', name: 'x', priceCents: p, regularCents: p, offer: false, url: '', match: 'codigo' as const });
    const web = (p: number, host: string) => ({ ...shop(p), source: host, label: host, match: 'web' as const });
    expect(dropWebOutliers([shop(210), web(230, 'a.pe'), web(2400, 'pack.pe'), web(50, 'viejo.pe')]).map((r) => r.source)).toEqual(['plazavea', 'a.pe']);
    expect(dropWebOutliers([web(230, 'a.pe'), web(240, 'b.pe'), web(2500, 'c.pe')]).map((r) => r.source)).toEqual(['a.pe', 'b.pe']);
    expect(dropWebOutliers([web(230, 'a.pe'), web(2500, 'c.pe')])).toHaveLength(2); // con 2 no se sabe cuál es el raro
  });

  it('sin clave no se busca en la web', async () => {
    const { fetch, calls } = fakeFetch({});
    const a = await lookupLivePrices({ ean: EAN, q: Q }, { fetch, now: () => NOW, robots: new Map() });
    expect(a.web).toBe(false);
    expect(calls.some((c) => /tavily|serper|brave|serpapi/.test(c.url))).toBe(false);
  });

  it('la cadena: el primero con clave responde; el resto no se gasta', async () => {
    const { fetch, calls } = fakeFetch({ 'api.tavily.com': { results: [{ title: Q, url: 'https://vivanda.com.pe/x', content: 'S/ 2.50' }] } });
    const a = await lookupLivePrices({ ean: EAN, q: Q }, { fetch, now: () => NOW, robots: new Map(), webKeys: { tavily: 't', brave: 'b' } });
    expect(a.web).toBe(true);
    expect(a.webVia).toBe('Tavily');
    expect(a.results.map((r) => r.label)).toEqual(['vivanda.com.pe']);
    expect(calls.some((c) => c.url.includes('brave'))).toBe(false);
  });

  it('cupo agotado o clave mala: pausa y pasa al siguiente; la próxima consulta ya no lo intenta', async () => {
    const { fetch: base, calls } = fakeFetch({ 'google.serper.dev': { organic: [{ title: Q, link: 'https://bodega.pe/x', snippet: 'S/ 2.40' }] } });
    const fetch: LiveDeps['fetch'] = (url, init) => (url.includes('tavily') ? Promise.resolve({ status: 429, text: async () => '' }) : base(url, init));
    const webPauses = new Map();
    const deps = { fetch, now: () => NOW, robots: new Map(), webKeys: { tavily: 't', serper: 's' }, webPauses };
    const a = await lookupLivePrices({ ean: EAN, q: Q }, deps);
    expect(a.webVia).toBe('Serper');
    expect(a.results.map((r) => r.priceCents)).toEqual([240]);
    expect(webPauses.get('tavily')).toBeGreaterThan(NOW);
    const tavilyCalls = calls.filter((c) => c.url.includes('tavily')).length;
    await lookupLivePrices({ ean: EAN, q: 'Inca Kola 500 ml' }, deps);
    expect(calls.filter((c) => c.url.includes('tavily')).length).toBe(tavilyCalls);
  });

  it('todos fallan: «la web» no respondió y las tiendas siguen', async () => {
    const { fetch: base } = fakeFetch({ 'www.plazavea.com.pe/api/catalog_system/pub/products/search?fq=alternateIds_Ean': [vtexItem('Chocolate SUBLIME 30g', EAN, 2.1)] });
    const fetch: LiveDeps['fetch'] = (url, init) =>
      url.includes('tavily') ? Promise.resolve({ status: 401, text: async () => '' }) : url.includes('brave') ? Promise.reject(new Error('sin red')) : base(url, init);
    const a = await lookupLivePrices({ ean: EAN, q: Q }, { fetch, now: () => NOW, robots: new Map(), webKeys: { tavily: 't', brave: 'b' } });
    expect(a.failed).toContain('la web');
    expect(a.results.map((r) => r.source)).toEqual(['plazavea']);
  });

  it('respuesta rara (no es JSON o cambió la forma): se trata como falla y se pasa al siguiente', async () => {
    const { fetch: base } = fakeFetch({ 'api.search.brave.com': braveJson([{ title: Q, url: 'https://otra.pe/d', description: 'S/ 2.20' }]) });
    const fetch: LiveDeps['fetch'] = (url, init) => (url.includes('tavily') ? Promise.resolve({ status: 200, text: async () => '<html>' }) : base(url, init));
    const a = await lookupLivePrices({ ean: EAN, q: Q }, { fetch, now: () => NOW, robots: new Map(), webKeys: { tavily: 't', brave: 'b' } });
    expect(a.webVia).toBe('Brave');
  });

  it('un buscador colgado no se come el tiempo de los demás', async () => {
    const { fetch } = fakeFetch({ 'serpapi.com': { organic_results: [{ title: Q, link: 'https://otra.pe/d', snippet: 'S/ 2.20' }] } }, { slow: ['tavily'] });
    const t0 = Date.now();
    const a = await lookupLivePrices({ ean: EAN, q: Q }, { fetch, timeoutMs: 400, robots: new Map(), webKeys: { tavily: 't', serpapi: 'p' } });
    expect(Date.now() - t0).toBeLessThan(3_000);
    expect(a.webVia).toBe('SerpApi');
  });

  it('sin precios en uno, prueba uno más y para (no gasta el cupo de todos)', async () => {
    const { fetch, calls } = fakeFetch({ 'api.tavily.com': { results: [] }, 'google.serper.dev': { organic: [] }, 'api.search.brave.com': braveJson([]) });
    const a = await lookupLivePrices({ ean: EAN, q: Q }, { fetch, now: () => NOW, robots: new Map(), webKeys: { tavily: 't', serper: 's', brave: 'b' } });
    expect(a.failed).not.toContain('la web');
    expect(calls.some((c) => c.url.includes('brave'))).toBe(false);
  });
});
