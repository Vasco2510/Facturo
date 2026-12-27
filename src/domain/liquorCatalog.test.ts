import { describe, expect, it } from 'vitest';
import {
  DRINK_STORES,
  brandName,
  cleanMarketDrink,
  dedupeDrinks,
  drinkContent,
  drinkKind,
  drinkSummary,
  drinksToCatalog,
  gtinValid,
  isPack,
  marketDrinksLoadSql,
  parseTottusDrinks,
  parseVtexDrinks,
  tottusTermPath,
  vtexCategoryPath,
  type MarketDrink,
} from './liquorCatalog';

const AT = '2026-12-27T18:00:00.000Z';
const store = (id: string) => DRINK_STORES.find((s) => s.id === id)!;

// La forma de una página real del catálogo VTEX (datos inventados).
const vtexProduct = (over: Record<string, unknown> = {}, offer: Record<string, unknown> = {}, ean = '7758218196017') => ({
  productId: '5375',
  productName: 'Espumante SANTIAGO QUEIROLO Primado Botella 750ml',
  brand: 'SANTIAGO QUEIROLO',
  categories: ['/Vinos, licores y cervezas/Espumantes/Otros Espumantes/', '/Vinos, licores y cervezas/'],
  link: 'https://www.plazavea.com.pe/espumante-santiago-queirolo-primado-botella-750ml/p',
  items: [{ itemId: '5121', ean, sellers: [{ commertialOffer: { Price: 12.8, ListPrice: 14.5, PriceWithoutDiscount: 14.5, IsAvailable: true, ...offer } }] }],
  ...over,
});

describe('qué es bebida alcohólica y de qué tipo', () => {
  it('por el nombre, la primera palabra que aparece manda', () => {
    expect(drinkKind('Pisco QUEIROLO Quebranta Botella 750ml')).toBe('pisco');
    expect(drinkKind('Licor de Pisco Macerado de Maracuyá 500ml')).toBe('licor');
    expect(drinkKind('Cerveza PILSEN CALLAO Lata 355ml')).toBe('cerveza');
    expect(drinkKind('Chilcano de Pisco Lata 355ml')).toBe('coctel');
    expect(drinkKind('Vino Tinto TABERNERO Borgoña 750ml')).toBe('vino');
    expect(drinkKind('Ron CARTAVIO Black 750ml')).toBe('ron');
    expect(drinkKind('Whisky JOHNNIE WALKER Red Label 1L')).toBe('whisky');
    expect(drinkKind('Ginebra BEEFEATER 700ml')).toBe('gin');
    expect(drinkKind('Champagne MOET Brut 750ml')).toBe('espumante');
  });

  it('sin alcohol, vinagre o accesorios no cuentan; la categoría de la tienda ayuda si el nombre no basta', () => {
    expect(drinkKind('Cerveza sin alcohol HEINEKEN 0.0 355ml')).toBeNull();
    expect(drinkKind('Vinagre de vino tinto 500ml')).toBeNull();
    expect(drinkKind('Copas de vino x4')).toBeNull();
    expect(drinkKind('Jack Daniels Old No. 7 700ml', ['/Cervezas, Vinos y Licores/Licores/Whisky/'])).toBe('whisky');
    expect(drinkKind('Fanta naranja 500ml', ['/Bebidas/Gaseosas/'])).toBeNull();
    expect(drinkKind('Malibu 750ml', ['/Cervezas, Vinos y Licores/Sin Alcohol/'])).toBeNull();
  });

  it('packs, EAN y tamaño', () => {
    expect(isPack('Sixpack x2 Cerveza Cusqueña Trigo Botella 310ml')).toBe(true);
    expect(isPack('Cerveza PILSEN Lata 355ml x 6')).toBe(true);
    expect(isPack('Pisco 750 mL + Ginger Ale 1.5 L')).toBe(true);
    expect(isPack('Vino Tinto INTIPALKA Malbec 750ml')).toBe(false);
    expect(gtinValid('7758218196017')).toBe(true);
    expect(gtinValid('7758218196018')).toBe(false);
    expect(gtinValid('2050044304945')).toBe(false); // código interno de la tienda
    expect(gtinValid('12345')).toBe(false);
    expect(drinkContent('Botella 750ml')).toBe('750 ml');
    expect(drinkContent('Ron 1 L')).toBe('1 L');
    expect(drinkContent('Gaseosa 2.25 Lt')).toBe('2.25 L');
    expect(drinkContent('Pisco Acholado')).toBeUndefined();
    expect(brandName('SANTIAGO QUEIROLO')).toBe('Santiago Queirolo');
    expect(brandName('Cusqueña')).toBe('Cusqueña');
  });
});

describe('leer las tiendas', () => {
  it('VTEX: nombre, marca, tamaño, EAN, precio y oferta; lo raro se descarta', () => {
    const page = [
      vtexProduct(),
      vtexProduct({ productId: '9', productName: 'Copa de vino cristal' }),
      vtexProduct({ productId: '10', productName: 'Ron Cartavio 750ml' }, { Price: 0 }),
      vtexProduct({ productId: '11', productName: 'Vino Tinto Gato Negro 750ml', link: 'https://otra.com/x' }, { ListPrice: 0, PriceWithoutDiscount: 0 }, '2000000000001'),
      'basura',
      { productName: 'Sin id' },
    ];
    const r = parseVtexDrinks(page, store('plazavea'), AT);
    expect(r).toHaveLength(2);
    expect(r[0]).toEqual({
      store: 'plazavea', sku: '5375', name: 'Espumante SANTIAGO QUEIROLO Primado Botella 750ml', brand: 'Santiago Queirolo', content: '750 ml',
      ean: '7758218196017', kind: 'espumante', pack: false, priceCents: 1280, regularCents: 1450, available: true,
      url: 'https://www.plazavea.com.pe/espumante-santiago-queirolo-primado-botella-750ml/p', at: AT,
    });
    // Sin EAN válido, sin precio normal y con un enlace de otro sitio.
    expect(r[1]).toMatchObject({ sku: '11', regularCents: 1280, url: '' });
    expect(r[1].ean).toBeUndefined();
    expect(parseVtexDrinks({ error: 'x' }, store('wong'), AT)).toEqual([]);
  });

  it('Tottus: precio más bajo de la lista y el tachado como normal; trae el total para paginar', () => {
    const json = {
      data: {
        pagination: { count: 280, perPage: 48 },
        results: [
          { displayName: 'Pisco Pancho Fierro 750 mL + Ginger Ale 1.5 L', brand: 'PANCHO FIERRO', productId: '113374053', url: 'https://www.tottus.com.pe/tottus-pe/articulo/113374053/pack', prices: [{ crossed: false, price: ['34.90'] }] },
          { displayName: 'Pisco Quebranta TACAMA 700 ml', brand: 'TACAMA', productId: '2', url: 'https://www.tottus.com.pe/tottus-pe/articulo/2/p', prices: [{ crossed: false, price: ['39.90'] }, { crossed: true, price: ['45.00'] }] },
          { displayName: 'Galleta de vino', productId: '3', prices: [{ price: ['1.00'] }] },
          { displayName: 'Vodka sin precio', productId: '4', prices: [] },
        ],
      },
    };
    const r = parseTottusDrinks(json, store('tottus'), AT);
    expect(r.total).toBe(280);
    expect(r.drinks.map((d) => [d.sku, d.pack, d.priceCents, d.regularCents, d.brand])).toEqual([
      ['113374053', true, 3490, 3490, 'Pancho Fierro'],
      ['2', false, 3990, 4500, 'Tacama'],
    ]);
    expect(parseTottusDrinks(null, store('tottus'), AT)).toEqual({ drinks: [], total: 0 });
  });

  it('rutas de consulta', () => {
    expect(vtexCategoryPath('4180/4181', 50)).toBe('/api/catalog_system/pub/products/search/?fq=C:/4180/4181/&_from=50&_to=99');
    expect(tottusTermPath('sangría', 2)).toBe('/s/browse/v1/search/pe?Ntt=sangr%C3%ADa&page=2');
  });
});

describe('juntar, fichas del catálogo base y carga', () => {
  const d = (over: Partial<MarketDrink>): MarketDrink => ({
    store: 'plazavea', sku: '1', name: 'Pisco Quebranta TACAMA Botella 700ml', brand: 'Tacama', content: '700 ml', kind: 'pisco', pack: false,
    priceCents: 3990, regularCents: 3990, available: true, url: '', at: AT, ...over,
  });

  it('una lectura por tienda y producto (la última)', () => {
    const r = dedupeDrinks([d({ priceCents: 4000, at: '2026-12-27T10:00:00Z' }), d({ priceCents: 3800 }), d({ store: 'wong', sku: '7' })]);
    expect(r.map((x) => [x.store, x.priceCents])).toEqual([['plazavea', 3800], ['wong', 3990]]);
  });

  it('una ficha por bebida: por EAN, o por nombre + tamaño; sin packs', () => {
    const list = [
      d({ ean: '7751234567893', name: 'Pisco Quebranta TACAMA Botella 700ml' }),
      d({ store: 'wong', sku: '9', ean: '7751234567893', name: 'Pisco Tacama Quebranta 700ml' }),
      d({ store: 'tottus', sku: 't1', name: 'Vino Tinto TABERNERO Borgoña 750ml', brand: 'Tabernero', content: '750 ml', kind: 'vino' }),
      d({ store: 'metro', sku: 'm1', name: 'Vino Tinto TABERNERO Borgoña Botella 750ml', brand: 'Tabernero', content: '750 ml', kind: 'vino' }),
      d({ store: 'metro', sku: 'm2', name: 'Pack x6 Cerveza Pilsen 355ml', pack: true, kind: 'cerveza' }),
    ];
    const rows = drinksToCatalog(list, AT);
    expect(rows).toEqual([
      { source: 'mercado', source_id: 'ean:7751234567893', barcode: '7751234567893', name: 'Pisco Tacama Quebranta 700ml', brand: 'Tacama', content: '700 ml', category: 'Licores', unit: 'und', igv_kind: 'gravado', perishable: false, source_updated_at: AT },
      { source: 'mercado', source_id: 'n:vino tinto tabernero borgoña|750 ml', name: 'Vino Tinto TABERNERO Borgoña 750ml', brand: 'Tabernero', content: '750 ml', category: 'Licores', unit: 'und', igv_kind: 'gravado', perishable: false, source_updated_at: AT },
    ]);
    const sum = drinkSummary(list, rows);
    expect(sum).toMatchObject({ lecturas: 5, fichas: 2, fichasConEan: 1, porTipo: { pisco: 2, vino: 2 } });
    expect(sum.porTienda.metro).toEqual({ bebidas: 2, conEan: 0, packs: 1, ofertas: 0 });
  });

  it('cleanMarketDrink: mismas reglas que la base; el SQL va en partes', () => {
    expect(cleanMarketDrink(d({}))).toEqual(d({}));
    expect(cleanMarketDrink({ ...d({}), store: 'otra' })).toBeNull();
    expect(cleanMarketDrink({ ...d({}), regularCents: 100 })).toBeNull();
    expect(cleanMarketDrink({ ...d({}), kind: 'agua' })).toBeNull();
    expect(cleanMarketDrink({ ...d({}), url: 'https://otra.com/' })?.url).toBe('');
    const sql = marketDrinksLoadSql([d({ name: 'Ron $bebidas$ 750ml' }), d({ sku: '2' }), d({ sku: '3' })], 2);
    expect(sql).toHaveLength(2);
    expect(sql[0]).toMatch(/^select import_market_drinks\(\$bebidas\$\[.*\]\$bebidas\$::jsonb\);\n$/);
    expect(sql[0]).not.toContain('Ron $bebidas$');
  });
});
