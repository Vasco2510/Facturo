import { describe, expect, it } from 'vitest';
import {
  GROCERY_STORES,
  dedupeGroceries,
  groceriesToCatalog,
  groceriesToMarketPrices,
  groceryCategory,
  groceryContent,
  groceryPaths,
  grocerySummary,
  ownMarketPricesSql,
  parseVtexGroceries,
  vtexGroceryPath,
  type MarketGrocery,
} from './groceryCatalog';

const plazavea = GROCERY_STORES.find((s) => s.id === 'plazavea')!;
const makro = GROCERY_STORES.find((s) => s.id === 'makro')!;
const AT = '2026-12-29T16:00:00.000Z';

const vtex = (o: { id: string; name: string; brand?: string; ean?: string; price: number; list?: number; link?: string }) => ({
  productId: o.id,
  productName: o.name,
  brand: o.brand,
  link: o.link ?? `https://www.plazavea.com.pe/${o.id}/p`,
  items: [{ ean: o.ean, sellers: [{ commertialOffer: { Price: o.price, ListPrice: o.list ?? o.price, IsAvailable: true } }] }],
});

describe('groceryCategory', () => {
  it('manda la subcategoría cuando es más precisa', () => {
    expect(groceryCategory('Abarrotes', 'Arroz')).toBe('Abarrotes');
    expect(groceryCategory('Abarrotes', 'Galletas y Golosinas')).toBe('Galletas');
    expect(groceryCategory('Abarrotes', 'Snacks y Piqueos')).toBe('Snacks');
    expect(groceryCategory('Abarrotes', 'Chocolatería')).toBe('Golosinas');
    expect(groceryCategory('Quesos y Fiambres', 'Quesos Blandos')).toBe('Lácteos');
    expect(groceryCategory('Quesos y Fiambres', 'Embutidos')).toBe('Embutidos');
    expect(groceryCategory('Embutidos y Fiambres', 'Jamonadas')).toBe('Embutidos');
    expect(groceryCategory('Lácteos y Huevos', 'Leche')).toBe('Lácteos');
    expect(groceryCategory('Desayunos', 'Cereales')).toBe('Abarrotes');
    expect(groceryCategory('Aguas y Bebidas', 'Gaseosas')).toBe('Bebidas');
    expect(groceryCategory('Limpieza', 'Cuidado de la Ropa')).toBe('Limpieza');
    expect(groceryCategory('Higiene, Salud y Belleza', 'Cuidado del Cabello')).toBe('Cuidado personal');
    expect(groceryCategory('Panadería y Pastelería', 'Pan Envasado')).toBe('Panadería');
    expect(groceryCategory('Mascotas', 'Comida para perros')).toBe('Mascotas');
    expect(groceryCategory('Mascotas', 'Snacks para perros')).toBe('Mascotas');
    expect(groceryCategory('Desayunos', 'Modificadores de Leche')).toBe('Abarrotes');
  });

  it('deja fuera lo que no es de bodega', () => {
    expect(groceryCategory('Abarrotes', 'Canastas Navideñas')).toBeNull();
    expect(groceryCategory('Limpieza', 'Accesorios de Limpieza')).toBeNull();
    expect(groceryCategory('Panadería y Pastelería', 'Pan de la Casa')).toBeNull();
    expect(groceryCategory('Mascotas', 'Accesorios para gatos')).toBeNull();
    expect(groceryCategory('Cuidado Personal y Salud', 'Bienestar Sexual')).toBeNull();
    expect(groceryCategory('Vinos, licores y cervezas', 'Licores')).toBeNull();
    expect(groceryCategory('Tecnología', 'Celulares')).toBeNull();
    expect(groceryCategory('Electrohogar')).toBeNull();
  });
});

describe('groceryPaths', () => {
  it('arma la ruta de ids de cada subcategoría que sirve', () => {
    const tree = [
      { id: 431, name: 'Abarrotes', children: [{ id: 432, name: 'Arroz', children: [] }, { id: 1080, name: 'Canastas Navideñas', children: [] }, { id: 1037, name: 'Galletas y Golosinas', children: [] }] },
      { id: 679, name: 'Electrohogar', children: [{ id: 700, name: 'Cocina', children: [] }] },
      { id: 399, name: 'Limpieza', children: [] },
      { bad: true },
    ];
    expect(groceryPaths(tree)).toEqual([
      { path: '431/432', category: 'Abarrotes', label: 'Abarrotes › Arroz' },
      { path: '431/1037', category: 'Galletas', label: 'Abarrotes › Galletas y Golosinas' },
      { path: '399', category: 'Limpieza', label: 'Limpieza' },
    ]);
    expect(groceryPaths('nada')).toEqual([]);
    expect(vtexGroceryPath('431/432', 50)).toBe('/api/catalog_system/pub/products/search/?fq=C:/431/432/&_from=50&_to=99');
  });
});

describe('groceryContent', () => {
  it('lee ml, L, g y kg del nombre', () => {
    expect(groceryContent('Leche Gloria Evaporada Entera 400g')).toBe('400 g');
    expect(groceryContent('Arroz Costeño Extra 5kg')).toBe('5 kg');
    expect(groceryContent('Gaseosa Inca Kola 1.5L')).toBe('1.5 L');
    expect(groceryContent('Agua San Luis 625ml')).toBe('625 ml');
    expect(groceryContent('Detergente Bolívar')).toBeUndefined();
  });
});

describe('parseVtexGroceries', () => {
  it('lee producto, marca, código, precio y oferta', () => {
    const page = [
      vtex({ id: '1', name: 'Arroz Extra COSTEÑO Bolsa 750g', brand: 'COSTEÑO', ean: '7751271012345'.slice(0, 12) + '0', price: 4.2, list: 4.9 }),
      vtex({ id: '2', name: 'Sin precio', price: 0 }),
      vtex({ id: '3', name: 'Fideos Pack x 3', ean: '123', price: 9.9, link: 'https://otra.com/x' }),
      'basura',
    ];
    const got = parseVtexGroceries(page, plazavea, 'Abarrotes', AT);
    expect(got).toHaveLength(2);
    expect(got[0]).toMatchObject({ store: 'plazavea', sku: '1', brand: 'Costeño', content: '750 g', priceCents: 420, regularCents: 490, category: 'Abarrotes', pack: false, available: true });
    expect(got[1]).toMatchObject({ sku: '3', pack: true, url: '' });
    expect(got[1].ean).toBeUndefined();
    expect(parseVtexGroceries({}, plazavea, 'Abarrotes', AT)).toEqual([]);
  });
});

const g = (o: Partial<MarketGrocery> & Pick<MarketGrocery, 'store' | 'sku' | 'name'>): MarketGrocery => ({
  category: 'Abarrotes', pack: false, priceCents: 500, regularCents: 500, available: true, url: '', at: AT, ...o,
});

describe('fichas y precios', () => {
  const items = [
    g({ store: 'plazavea', sku: '1', name: 'Arroz Costeño Extra Bolsa 750g', ean: '7750243051187', brand: 'Costeño', content: '750 g' }),
    g({ store: 'wong', sku: '9', name: 'Arroz Costeño 750g', ean: '07750243051187', priceCents: 450, regularCents: 520 }),
    g({ store: 'makro', sku: '5', name: 'Arroz Costeño Extra 750 g', ean: '7750243051187', category: 'Snacks' }),
    g({ store: 'metro', sku: '2', name: 'Galleta Soda Pack x 6', ean: '7750168001210', pack: true }),
    g({ store: 'plazavea', sku: '3', name: 'Pan sin código' }),
  ];

  it('una ficha por código, nombre más corto y categoría más votada; sin packs ni productos sin código', () => {
    const cat = groceriesToCatalog(items, AT);
    expect(cat).toHaveLength(1);
    expect(cat[0]).toMatchObject({ source: 'mercado', source_id: 'ean:07750243051187', barcode: '07750243051187', name: 'Arroz Costeño 750g', brand: 'Costeño', content: '750 g', category: 'Abarrotes', unit: 'und' });
  });

  it('precios solo de las tiendas de market_prices, con código y sin packs', () => {
    const prices = groceriesToMarketPrices(items);
    expect(prices.map((p) => p.store)).toEqual(['plazavea', 'wong']);
    expect(prices[1]).toMatchObject({ barcode: '07750243051187', priceCents: 450, regularCents: 520, offer: true, match: 'codigo' });
    const s = grocerySummary(items, groceriesToCatalog(items, AT), prices);
    expect(s).toMatchObject({ lecturas: 5, fichas: 1, precios: 2, porCategoria: { Abarrotes: 1 } });
    expect(s.porTienda.plazavea).toEqual({ productos: 2, conEan: 1, ofertas: 0 });
  });

  it('el SQL carga solo los códigos de la bodega y no deja cerrar el literal', () => {
    const p = groceriesToMarketPrices([g({ store: 'plazavea', sku: '1', name: 'Evil $precios$ name', ean: '7750243051187' })]);
    const sql = ownMarketPricesSql(p);
    expect(sql).toContain('import_market_prices(');
    expect(sql).toContain('public.products p where p.barcode');
    expect(sql).toContain('public.product_codes c where c.code');
    expect(sql.match(/\$precios\$/g)).toHaveLength(2);
    expect(ownMarketPricesSql([])).toBe('');
  });

  it('una lectura por tienda y producto: la última', () => {
    const d = dedupeGroceries([g({ store: 'wong', sku: '1', name: 'A', at: '2026-12-29T10:00:00Z', priceCents: 100, regularCents: 100 }), g({ store: 'wong', sku: '1', name: 'A', at: '2026-12-29T11:00:00Z', priceCents: 200, regularCents: 200 }), g({ store: 'makro', sku: '1', name: 'A' })]);
    expect(d.map((x) => `${x.store}:${x.priceCents}`)).toEqual(['makro:500', 'wong:200']);
  });
});

it('Makro también se lee (sus fichas sirven aunque sus precios no entren a market_prices)', () => {
  const got = parseVtexGroceries([vtex({ id: '7', name: 'Aceite Primor 1L', ean: '7750243051187', price: 12, link: 'https://www.makro.plazavea.com.pe/x/p' })], makro, 'Abarrotes', AT);
  expect(got[0]).toMatchObject({ store: 'makro', url: 'https://www.makro.plazavea.com.pe/x/p', content: '1 L' });
});
