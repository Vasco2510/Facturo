import { describe, expect, it } from 'vitest';
import {
  cacheKey,
  contentOf,
  isFresh,
  nameScore,
  parseTottus,
  parseVtex,
  robotsAllows,
  sameBarcode,
  searchableBarcode,
  tottusSearchPath,
  vtexSearchPath,
  waitBefore,
} from './marketPrices';

const AT = '2026-12-23T12:00:00.000Z';

// Forma de /api/catalog_system/pub/products/search de VTEX (recortada de una respuesta real de Plaza Vea).
const vtex = (ean: string, price: number, list = price, qty = 5) => [
  {
    productName: 'Gaseosa KOLA INGLESA Botella 500ml',
    link: 'https://www.plazavea.com.pe/gaseosa-kola-inglesa-botella-500ml-20057688/p',
    items: [{ ean, nameComplete: 'Gaseosa KOLA INGLESA Botella 500ml', sellers: [{ commertialOffer: { Price: price, ListPrice: list, AvailableQuantity: qty } }] }],
  },
];

// Forma de /s/browse/v1/search/pe de Tottus (recortada).
const tottus = (items: { name: string; brand?: string; prices: { type: string; crossed?: boolean; price: string[] }[] }[]) => ({
  data: { results: items.map((i, n) => ({ displayName: i.name, brand: i.brand ?? '', url: `https://www.tottus.com.pe/tottus-pe/articulo/${n}`, prices: i.prices })) },
});

describe('robots.txt', () => {
  const PV = 'User-agent: * \nDisallow: /checkout\nDisallow: /sitemap/brand-1.xml\n\nSitemap: https://x/sitemap.xml';
  it('respeta Disallow y deja lo demás (Plaza Vea)', () => {
    expect(robotsAllows({ status: 200, text: PV }, vtexSearchPath('7750182002363'))).toBe(true);
    expect(robotsAllows({ status: 200, text: PV }, '/checkout/cart')).toBe(false);
  });

  it('con dos grupos «*» se juntan; comodines y la regla más larga gana (Tottus)', () => {
    const T = 'User-agent: *\nDisallow:\n\nUser-agent: *\nDisallow: /cgi-bin/\nDisallow: /tottus-pe/basket*\nAllow: /tottus-pe/basket/publico$';
    expect(robotsAllows({ status: 200, text: T }, tottusSearchPath('inca kola'))).toBe(true);
    expect(robotsAllows({ status: 200, text: T }, '/tottus-pe/basketx')).toBe(false);
    expect(robotsAllows({ status: 200, text: T }, '/tottus-pe/basket/publico')).toBe(true);
  });

  it('un grupo propio del recolector manda sobre «*»', () => {
    const R = 'User-agent: *\nDisallow:\n\nUser-agent: FacturoPrecios\nDisallow: /';
    expect(robotsAllows({ status: 200, text: R }, '/api/x')).toBe(false);
  });

  it('RFC 9309: 404 = sin reglas; 500 (como Metro y Wong hoy) o sin respuesta = no se entra', () => {
    expect(robotsAllows({ status: 404, text: '' }, '/api')).toBe(true);
    expect(robotsAllows({ status: 500, text: 'Something exploded' }, '/api')).toBe(false);
    expect(robotsAllows(null, '/api')).toBe(false);
  });
});

describe('VTEX por código', () => {
  it('toma precio, precio normal y disponibilidad solo si el EAN coincide', () => {
    expect(parseVtex(vtex('7750182002363', 2.7), 'plazavea', '7750182002363', AT)).toEqual([
      {
        store: 'plazavea', barcode: '7750182002363', name: 'Gaseosa KOLA INGLESA Botella 500ml', priceCents: 270, regularCents: 270,
        offer: false, available: true, url: 'https://www.plazavea.com.pe/gaseosa-kola-inglesa-botella-500ml-20057688/p', at: AT, match: 'codigo',
      },
    ]);
    expect(parseVtex(vtex('7750182009999', 2.7), 'plazavea', '7750182002363', AT)).toEqual([]);
  });

  it('oferta (precio de lista mayor), sin stock, precio cero o respuesta rara', () => {
    expect(parseVtex(vtex('7750182002363', 2.5, 2.9, 0), 'metro', '7750182002363', AT)[0]).toMatchObject({ priceCents: 250, regularCents: 290, offer: true, available: false });
    expect(parseVtex(vtex('7750182002363', 0), 'wong', '7750182002363', AT)).toEqual([]);
    expect(parseVtex({ error: 'x' }, 'wong', '7750182002363', AT)).toEqual([]);
    expect(sameBarcode('0012345678905', '12345678905')).toBe(true);
  });
});

describe('Tottus por nombre', () => {
  it('lee el contenido en ml, g o und', () => {
    expect(contentOf('Gaseosa Inca Kola Botella 500 mL')).toEqual({ amount: 500, unit: 'ml' });
    expect(contentOf('Aceite Primor 1 L')).toEqual({ amount: 1000, unit: 'ml' });
    expect(contentOf('Arroz Costeño 1kg')).toEqual({ amount: 1000, unit: 'g' });
    expect(contentOf('Atún 170 gr')).toEqual({ amount: 170, unit: 'g' });
    expect(contentOf('Galletas sin tamaño')).toBeNull();
  });

  it('parecido de nombres', () => {
    expect(nameScore('Gaseosa Inca Kola 500 ml', 'Gaseosa Inca Kola Botella 500 mL INCA KOLA')).toBeGreaterThanOrEqual(0.8);
    expect(nameScore('Gaseosa Inca Kola 500 ml', 'Gaseosa Coca Cola Botella 500 mL')).toBeLessThan(0.6);
  });

  it('elige el más parecido con el mismo contenido; la oferta sale del precio tachado; el precio con tarjeta no cuenta', () => {
    const json = tottus([
      { name: 'Gaseosa Inca Kola Botella 1.5 L', brand: 'INCA KOLA', prices: [{ type: 'internetPrice', price: ['6.90'] }] },
      { name: 'Gaseosa Inca Kola Botella 500 mL', brand: 'INCA KOLA', prices: [{ type: 'cmrPrice', price: ['2.50'] }, { type: 'internetPrice', price: ['3'] }, { type: 'normalPrice', crossed: true, price: ['3.50'] }] },
      { name: 'Gaseosa Coca Cola Botella 500 mL', brand: 'COCA COLA', prices: [{ type: 'internetPrice', price: ['3.20'] }] },
    ]);
    const r = parseTottus(json, '7750182002363', 'Gaseosa Inca Kola 500 ml', AT);
    expect(r).toMatchObject({ store: 'tottus', name: 'Gaseosa Inca Kola Botella 500 mL', priceCents: 300, regularCents: 350, offer: true, match: 'nombre', url: 'https://www.tottus.com.pe/tottus-pe/articulo/1' });
    expect(r!.score).toBeGreaterThanOrEqual(0.6);
  });

  it('nada parecido, otro contenido o respuesta vacía: sin lectura', () => {
    const otro = tottus([{ name: 'Gaseosa Inca Kola Botella 1 L', prices: [{ type: 'internetPrice', price: ['4.90'] }] }]);
    expect(parseTottus(otro, '1', 'Gaseosa Inca Kola 500 ml', AT)).toBeNull();
    expect(parseTottus(tottus([{ name: 'Detergente Ariel 500 g', prices: [{ type: 'internetPrice', price: ['5'] }] }]), '1', 'Gaseosa Inca Kola 500 ml', AT)).toBeNull();
    expect(parseTottus({ data: { results: [] } }, '1', 'Gaseosa', AT)).toBeNull();
    // Sin contenido en la ficha no se adivina (caso real: «Salchicha Suiza» → «Salchicha de Huacho Suiza»).
    expect(parseTottus(tottus([{ name: 'Salchicha de Huacho Suiza Empaque 200 g', prices: [{ type: 'internetPrice', price: ['6.90'] }] }]), '1', 'Salchicha Suiza', AT)).toBeNull();
  });
});

describe('caché y ritmo', () => {
  it('una lectura vale 3 días; una con fecha futura no', () => {
    const now = new Date('2026-12-23T12:00:00Z');
    expect(isFresh({ at: '2026-12-21T12:00:00Z' }, now)).toBe(true);
    expect(isFresh({ at: '2026-12-20T11:00:00Z' }, now)).toBe(false);
    expect(isFresh({ at: '2026-12-24T12:00:00Z' }, now)).toBe(false);
    expect(isFresh(undefined, now)).toBe(false);
    expect(cacheKey('tottus', '775')).toBe('tottus:775');
  });

  it('1 consulta cada 2 s por tienda', () => {
    expect(waitBefore(undefined, 10_000)).toBe(0);
    expect(waitBefore(9_500, 10_000)).toBe(1_500);
    expect(waitBefore(5_000, 10_000)).toBe(0);
  });

  it('solo se buscan códigos reales (no los internos 200… ni los cortos)', () => {
    expect(searchableBarcode('7750182002363')).toBe(true);
    expect(searchableBarcode('12345670')).toBe(true);
    expect(searchableBarcode('2000000000015')).toBe(false);
    expect(searchableBarcode('123')).toBe(false);
  });
});

describe('qué buscar', () => {
  it('de un respaldo de la base: activos con código real, sin repetir, con marca y contenido en el nombre', async () => {
    const { marketTargets, productsFromBackupCsv } = await import('./marketPrices');
    const rows = [
      ['id', 'barcode', 'name', 'active', 'brand', 'content'],
      ['1', '7750182002363', 'Gaseosa', 't', 'Inca Kola', '500 ml'],
      ['2', '7750182002363', 'Gaseosa repetida', 't', '', ''],
      ['3', '2000000000015', 'Pan', 't', '', ''],
      ['4', '7751271027656', 'Leche', 'f', 'Gloria', ''],
    ];
    expect(marketTargets(productsFromBackupCsv(rows))).toEqual([{ barcode: '7750182002363', label: 'Gaseosa Inca Kola 500 ml' }]);
    expect(productsFromBackupCsv([['x']])).toEqual([]);
    // catalog_base.csv: sin «active», lo oculto no cuenta.
    expect(productsFromBackupCsv([['barcode', 'name', 'hidden'], ['7750182002363', 'Gaseosa', 'f'], ['7751271027656', 'Leche', 't']]).map((p) => p.active)).toEqual([true, false]);
  });
});

describe('SQL de carga', () => {
  it('una sentencia por trozo y un nombre no puede cerrar el literal', async () => {
    const { marketPricesLoadSql } = await import('./marketPrices');
    const p = { store: 'plazavea', barcode: '7750182002363', name: 'Raro $precios$; drop table x;', priceCents: 270, regularCents: 270, offer: false, available: true, url: '', at: AT, match: 'codigo' } as const;
    const sql = marketPricesLoadSql([p, p, p], 2);
    expect(sql.match(/^select import_market_prices\(\$precios\$\[/gm)).toHaveLength(2);
    expect(sql.match(/\$precios\$/g)).toHaveLength(4);
    expect(sql).toContain('Raro ; drop table x;');
    expect(marketPricesLoadSql([])).toBe('');
  });
});
