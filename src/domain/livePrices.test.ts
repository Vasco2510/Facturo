import { describe, expect, it } from 'vitest';
import {
  LIVE_TIMEOUT_MS,
  createLiveHandler,
  liveQueryText,
  liveRange,
  liveSummaryText,
  lookupLivePrices,
  parseVtexByName,
  parseWebSearch,
  solesIn,
  webSearchUrl,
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

describe('consulta en vivo: la web (bloque 235)', () => {
  const brave = (results: { title: string; url: string; description?: string; extra_snippets?: string[] }[]) => ({ web: { results } });

  it('arma «… precio» y lee precios en soles', () => {
    expect(webSearchUrl('Chocolate Sublime 30 g')).toContain('q=Chocolate+Sublime+30+g+precio');
    expect(solesIn('Oferta S/ 2.30 c/u')).toBe(230);
    expect(solesIn('S/.2,30')).toBe(230);
    expect(solesIn('S/ 12')).toBe(1200);
    expect(solesIn('USD 2.30')).toBeNull();
  });

  it('un sitio por dominio, con precio, del mismo producto y sin repetir las tiendas directas', () => {
    const json = brave([
      { title: 'Chocolate Sublime Clásico 30 g - Vivanda', url: 'https://www.vivanda.com.pe/sublime/p', description: 'Precio S/ 2.50' },
      { title: 'Chocolate Sublime 30g', url: 'https://www.vivanda.com.pe/otro', description: 'S/ 2.40' },
      { title: 'Chocolate Sublime 30 g | Plaza Vea', url: 'https://www.plazavea.com.pe/x/p', description: 'S/ 2.10' },
      { title: 'Chocolate Sublime Almendras 30 g', url: 'https://bodega.pe/a', description: 'S/ 3.00' },
      { title: 'Chocolate Sublime 72 g', url: 'https://bodega.pe/b', description: 'S/ 5.00' },
      { title: 'Chocolate Sublime 30 g', url: 'https://sinprecio.pe/c', description: 'Rico chocolate' },
      { title: 'Chocolate Sublime 30 g', url: 'https://otra.pe/d', extra_snippets: ['Ahora a S/ 2.20'] },
      { title: 'Chocolate Sublime 30 g', url: 'http://inseguro.pe/e', description: 'S/ 1.00' },
    ]);
    const got = parseWebSearch(json, 'Chocolate Sublime 30 g');
    expect(got.map((r) => [r.label, r.priceCents, r.match])).toEqual([['vivanda.com.pe', 250, 'web'], ['otra.pe', 220, 'web']]);
  });

  it('con clave se busca en la web a la vez que en las tiendas; sin clave, no', async () => {
    const webJson = brave([{ title: 'Chocolate Sublime 30 g', url: 'https://vivanda.com.pe/x', description: 'S/ 2.50' }]);
    const { fetch, calls } = fakeFetch({ 'api.search.brave.com': webJson });
    const withKey = await lookupLivePrices({ ean: EAN, q: 'Chocolate Sublime 30 g' }, { fetch, now: () => NOW, robots: new Map(), webKey: 'clave' });
    expect(withKey.web).toBe(true);
    expect(withKey.results.map((r) => r.label)).toEqual(['vivanda.com.pe']);
    expect(calls.filter((c) => c.url.includes('brave'))).toHaveLength(1);
    const noKey = await lookupLivePrices({ ean: EAN, q: 'Chocolate Sublime 30 g' }, { fetch, now: () => NOW, robots: new Map() });
    expect(noKey.web).toBe(false);
    expect(calls.filter((c) => c.url.includes('brave'))).toHaveLength(1);
  });

  it('cupo agotado o clave mala: «la web» no respondió, lo demás sigue', async () => {
    const { fetch: base } = fakeFetch({});
    const fetch: LiveDeps['fetch'] = (url, init) => (url.includes('brave') ? Promise.resolve({ status: 429, text: async () => '' }) : base(url, init));
    const a = await lookupLivePrices({ ean: EAN, q: 'Chocolate Sublime 30 g' }, { fetch, now: () => NOW, robots: new Map(), webKey: 'clave' });
    expect(a.failed).toEqual(['la web']);
  });
});
