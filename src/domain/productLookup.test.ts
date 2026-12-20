import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOOKUP,
  LOOKUP_NOTICE,
  createOffLookup,
  isLookupCode,
  isOffImageUrl,
  lookupProblem,
  nameWithoutExtras,
  noteWithSource,
  normalizeLookup,
  offUrl,
  parseOffProduct,
  type FetchLike,
} from './productLookup';
import { DEFAULT_SETTINGS, normalizeSettings } from './settings';

const INCA = '7751271000000';
const okFetch = (body: unknown, status = 200): { fn: FetchLike; urls: string[] } => {
  const urls: string[] = [];
  return { urls, fn: async (url) => (urls.push(url), { ok: status >= 200 && status < 300, status, json: async () => body }) };
};
const offBody = {
  status: 1,
  product: {
    product_name: 'Inca Kola Gaseosa 500ml',
    brands: 'Inca Kola, Coca-Cola',
    quantity: '500 ml',
    categories_tags: ['en:beverages', 'es:gaseosas'],
    image_front_small_url: 'https://images.openfoodfacts.org/images/products/775/127/100/0000/front_es.3.200.jpg',
  },
};

describe('configuración de la base pública', () => {
  it('viene apagada por defecto y se normaliza', () => {
    expect(DEFAULT_SETTINGS.lookup).toEqual({ enabled: false, usePhoto: false });
    expect(normalizeSettings({}).lookup).toEqual(DEFAULT_LOOKUP);
    expect(normalizeLookup({ enabled: true, usePhoto: 'sí', otra: 1 })).toEqual({ enabled: true, usePhoto: false });
    expect(normalizeLookup(null)).toEqual(DEFAULT_LOOKUP);
    expect(lookupProblem({ enabled: true, usePhoto: false })).toBeNull();
  });
  it('el aviso dice que solo se envía el código de barras y cita ODbL', () => {
    expect(LOOKUP_NOTICE).toMatch(/Solo se envía el código de barras/);
    expect(LOOKUP_NOTICE).toMatch(/ODbL/);
  });
});

describe('qué códigos se consultan', () => {
  it('solo EAN/UPC válidos de producto; nunca internos ni inválidos', () => {
    expect(isLookupCode(INCA)).toBe(true);
    expect(isLookupCode('77501820')).toBe(true);
    expect(isLookupCode('2000000000015')).toBe(false);
    expect(isLookupCode('7751271000001')).toBe(false);
    expect(isLookupCode('PROD-001')).toBe(false);
    expect(isLookupCode('')).toBe(false);
  });
});

describe('ficha propuesta desde Open Food Facts', () => {
  it('arma nombre, marca, contenido y categoría; quita la marca y el contenido del nombre', () => {
    const info = parseOffProduct(offBody, INCA, ['Bebidas'])!;
    expect(info).toMatchObject({ code: INCA, name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml', category: 'Bebidas', source: 'Open Food Facts' });
    expect(info.imageUrl).toMatch(/^https:\/\/images\.openfoodfacts\.org\//);
    expect(info.sourceUrl).toContain(INCA);
  });
  it('sin producto, sin nombre ni marca o con otra forma da null', () => {
    expect(parseOffProduct({ status: 0 }, INCA)).toBeNull();
    expect(parseOffProduct({ status: 1, product: { quantity: '1 kg' } }, INCA)).toBeNull();
    expect(parseOffProduct(null, INCA)).toBeNull();
    expect(parseOffProduct('x', INCA)).toBeNull();
  });
  it('limpia texto de terceros: HTML, control y largos', () => {
    const info = parseOffProduct({ status: 1, product: { product_name: `<b>Galleta</b>\u0007 soda ${'x'.repeat(300)}`, brands: 'Field' } }, INCA)!;
    expect(info.name).not.toMatch(/[<>\u0007]/);
    expect(info.name.length).toBeLessThanOrEqual(80);
  });
  it('solo acepta fotos https de Open Food Facts', () => {
    expect(isOffImageUrl('https://images.openfoodfacts.org/a.jpg')).toBe(true);
    expect(isOffImageUrl('http://images.openfoodfacts.org/a.jpg')).toBe(false);
    expect(isOffImageUrl('https://evil.example.com/openfoodfacts.org.jpg')).toBe(false);
    const info = parseOffProduct({ status: 1, product: { product_name: 'Sal', image_front_url: 'https://evil.example.com/a.jpg' } }, INCA)!;
    expect(info.imageUrl).toBeUndefined();
  });
  it('nameWithoutExtras no deja el nombre vacío', () => {
    expect(nameWithoutExtras('Inca Kola', 'Inca Kola', undefined)).toBe('Inca Kola');
    expect(nameWithoutExtras('Leche Gloria 400g', 'Gloria', '400 g')).toBe('Leche');
  });
  it('la nota cita la fuente (y la foto solo si se trae) sin pisar la nota existente', () => {
    expect(noteWithSource('', false)).toBe('Datos: Open Food Facts (ODbL)');
    expect(noteWithSource('lo trae el lunes', true)).toBe('lo trae el lunes · Datos: Open Food Facts (ODbL) · Foto: Open Food Facts (CC BY-SA)');
    expect(noteWithSource(noteWithSource('', false), false)).toBe('Datos: Open Food Facts (ODbL)');
  });
});

describe('adaptador Open Food Facts (con fetch falso, sin red)', () => {
  it('encontrado: pide solo el código y devuelve la ficha', async () => {
    const f = okFetch(offBody);
    const r = await createOffLookup({ fetchFn: f.fn, online: () => true }).lookup(INCA);
    expect(r.status).toBe('found');
    expect(f.urls).toHaveLength(1);
    expect(f.urls[0]).toBe(offUrl(INCA));
    expect(f.urls[0]).toContain(`/api/v2/product/${INCA}`);
  });
  it('no encontrado: 404 o status 0', async () => {
    expect((await createOffLookup({ fetchFn: okFetch({}, 404).fn, online: () => true }).lookup(INCA)).status).toBe('not_found');
    expect((await createOffLookup({ fetchFn: okFetch({ status: 0 }).fn, online: () => true }).lookup(INCA)).status).toBe('not_found');
  });
  it('sin conexión, con error de red, 500 o muy lenta no se rompe', async () => {
    const never = okFetch({});
    const off = await createOffLookup({ fetchFn: never.fn, online: () => false }).lookup(INCA);
    expect(off).toMatchObject({ status: 'unavailable' });
    expect(never.urls).toHaveLength(0);
    const boom = await createOffLookup({ fetchFn: async () => { throw new TypeError('Failed to fetch'); }, online: () => true }).lookup(INCA);
    expect(boom.status).toBe('unavailable');
    expect((await createOffLookup({ fetchFn: okFetch({}, 500).fn, online: () => true }).lookup(INCA)).status).toBe('unavailable');
    const slow: FetchLike = (_u, init) => new Promise((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('abort'))));
    expect((await createOffLookup({ fetchFn: slow, timeoutMs: 10, online: () => true }).lookup(INCA)).status).toBe('unavailable');
  });
  it('un código interno ni siquiera sale de la app', async () => {
    const f = okFetch(offBody);
    const r = await createOffLookup({ fetchFn: f.fn, online: () => true }).lookup('2000000000015');
    expect(r.status).toBe('skipped');
    expect(f.urls).toHaveLength(0);
  });
});
