import { describe, expect, it } from 'vitest';
import {
  codeFromScan, contentLabel, draftFullName, draftProductName, guessCategory, normalizeDictation, parseProductDictation, productFromDraft,
  type ProductDraft,
} from './productDictation';
import type { Product } from './types';

const ctx = {
  categories: ['Bebidas', 'Abarrotes', 'Lácteos', 'Limpieza', 'Golosinas'],
  suppliers: [{ id: 's1', name: 'Alicorp' }, { id: 's2', name: 'Distribuidora Don Lucho' }, { id: 's3', name: 'Gloria' }],
  today: '2026-12-17',
};

/** Lo que debe salir de cada frase (solo se revisan los campos que se escriben; `null` = no debe salir). */
interface Expected {
  name?: string | null;
  brand?: string | null;
  content?: string | null;
  unit?: 'und' | 'kg';
  category?: [string, boolean] | null; // [nombre, es nueva]
  price?: number | null;
  cost?: number | null;
  stock?: number | null;
  min?: number | null;
  supplier?: [string, boolean] | null; // [nombre, es nuevo]
  expiry?: string | null;
  note?: string | null;
  leftover?: string[];
  /** Nombre completo (nombre + marca + contenido) que arma `draftFullName`. */
  full?: string;
}

function check(phrase: string, exp: Expected) {
  const d = parseProductDictation(phrase, ctx);
  const got = {
    name: d.name?.value ?? null,
    brand: d.brand?.value ?? null,
    content: d.content?.value.label ?? null,
    unit: d.unit.value,
    category: d.category ? [d.category.value.name, d.category.value.isNew] : null,
    price: d.priceCents?.value ?? null,
    cost: d.costCents?.value ?? null,
    stock: d.stock?.value ?? null,
    min: d.minStock?.value ?? null,
    supplier: d.supplier ? [d.supplier.value.name, d.supplier.value.isNew] : null,
    expiry: d.expiry?.value ?? null,
    note: d.note?.value ?? null,
    leftover: d.leftover,
    full: draftFullName(d),
  } as Record<string, unknown>;
  const want: Record<string, unknown> = {};
  const picked: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(exp)) {
    want[k] = v;
    picked[k] = got[k];
  }
  expect(picked, phrase).toEqual(want);
  return d;
}

// Frases como las diría el dueño de una bodega (y como las escribe el dictado de Chrome: sin puntuación,
// números a veces en cifras y a veces en palabras).
const PHRASES: [string, Expected][] = [
  ['gaseosa inca kola de 500 ml a 2.50', { name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml', unit: 'und', category: ['Bebidas', false], price: 250, full: 'Gaseosa Inca Kola 500 ml' }],
  ['Inca Kola medio litro a dos cincuenta tengo 24 botellas', { name: null, brand: 'Inca Kola', content: '500 ml', price: 250, stock: 24, full: 'Inca Kola 500 ml' }],
  ['eh arroz costeño a granel a cuatro veinte el kilo', { name: 'Arroz', brand: 'Costeño', unit: 'kg', content: null, category: ['Abarrotes', false], price: 420, full: 'Arroz Costeño' }],
  ['leche gloria evaporada 400 gramos cuesta 3.20 y lo vendo a 3.80 stock 48 mínimo 12', { name: 'Leche evaporada', brand: 'Gloria', content: '400 g', category: ['Lácteos', false], price: 380, cost: 320, stock: 48, min: 12, supplier: null, full: 'Leche evaporada Gloria 400 g' }],
  ['aceite primor de un litro me cuesta 8 soles con 50 y lo vendo a 9.90', { name: 'Aceite', brand: 'Primor', content: '1 L', price: 990, cost: 850 }],
  ['galleta soda field paquete de 6 unidades a S/ 1.20', { name: 'Galleta soda', brand: 'Field', content: '6 und', unit: 'und', category: ['Galletas', true], price: 120, stock: null }],
  ['este detergente bolívar de 350 gramos a tres soles con cincuenta céntimos proveedor alicorp', { name: 'Detergente', brand: 'Bolívar', content: '350 g', category: ['Limpieza', false], price: 350, supplier: ['Alicorp', false] }],
  ['atún florida 170 g precio 5.50 costo 4.20 vence el 15 de marzo del 2028', { name: 'Atún', brand: 'Florida', content: '170 g', price: 550, cost: 420, expiry: '2028-03-15' }],
  ['yogurt gloria fresa 1 litro a 6.50 vence en marzo', { name: 'Yogurt fresa', brand: 'Gloria', content: '1 L', price: 650, expiry: '2027-03-31', supplier: null }],
  ['agua cielo 625 ml a 1 sol stock inicial 30 mínimo 6', { name: 'Agua', brand: 'Cielo', content: '625 ml', price: 100, stock: 30, min: 6 }],
  ['chocolate sublime a 1.50 tengo 50 unidades lo trae distribuidora don lucho', { name: 'Chocolate', brand: 'Sublime', category: ['Golosinas', false], price: 150, stock: 50, supplier: ['Distribuidora Don Lucho', false], leftover: [] }],
  ['fideos don vittorio spaghetti medio kilo a tres punto ochenta', { name: 'Fideos spaghetti', brand: 'Don Vittorio', content: '500 g', price: 380 }],
  ['Azúcar rubia a granel 3.60 el kilo tengo 50 kilos', { name: 'Azúcar rubia', unit: 'kg', price: 360, stock: 50, category: ['Abarrotes', false] }],
  ['cerveza pilsen lata 355 ml a 4.50 categoría licores', { name: 'Cerveza lata', brand: 'Pilsen', content: '355 ml', price: 450, category: ['Licores', true] }],
  ['papel higiénico suave paquete de 4 a 5 soles nota viene en paquete de 4 rollos', { name: 'Papel higiénico', brand: 'Suave', content: '4 und', price: 500, note: 'Viene en paquete de 4 rollos', category: ['Cuidado personal', true] }],
  ['coca cola 1.5 litros a 7 soles', { name: null, brand: 'Coca-Cola', content: '1.5 L', price: 700, full: 'Coca-Cola 1.5 L' }],
  ['inca kola litro y medio a siete soles', { brand: 'Inca Kola', content: '1.5 L', price: 700 }],
  ['galletas oreo 36 gramos a 80 céntimos', { name: 'Galletas', brand: 'Oreo', content: '36 g', price: 80 }],
  ['pan de molde bimbo a 8.90 vence 20/12/2026', { name: 'Pan de molde', brand: 'Bimbo', price: 890, expiry: '2026-12-20', category: ['Panadería', true] }],
  ['shampoo sedal sachet a 1 sol tengo 2 docenas', { name: 'Shampoo sachet', brand: 'Sedal', price: 100, stock: 24 }],
  ['lejía clorox un litro a 3.50 marca clorox', { name: 'Lejía', brand: 'Clorox', content: '1 L', price: 350, full: 'Lejía Clorox 1 L' }],
  ['huevos a 50 céntimos la unidad tengo 90', { name: 'Huevos', price: 50, stock: 90, leftover: [] }],
  ['mantequilla laive 200 gramos a 8 50', { name: 'Mantequilla', brand: 'Laive', content: '200 g', price: 850, category: ['Lácteos', false] }],
  ['sal marina emsal de un kilo a 1.80', { name: 'Sal marina', brand: 'Emsal', content: '1 kg', unit: 'und', price: 180 }],
  ['filtrante de manzanilla mcCormick caja de 25 sobres a 4.50', { name: 'Filtrante de manzanilla', brand: 'McCormick', content: '25 und', price: 450 }],
  ['ron cartavio 750 ml cuesta 22 y lo vendo a 28 soles', { name: 'Ron', brand: 'Cartavio', content: '750 ml', price: 2800, cost: 2200, category: ['Licores', true] }],
  ['jabón protex 110 gramos a 3:50', { name: 'Jabón', brand: 'Protex', content: '110 g', price: 350 }],
  ['mayonesa alacena 100 cc a 2.20 costo 1.80 avísame cuando queden 3', { name: 'Mayonesa', brand: 'Alacena', content: '100 ml', price: 220, cost: 180, min: 3 }],
  ['piqueo snax a 2.50 marca karinto', { name: 'Piqueo snax', brand: 'Karinto', price: 250, category: ['Snacks', true] }],
  ['vela misionera a 50 céntimos stock 100 proveedor bodega mayorista el chino', { name: 'Vela misionera', price: 50, stock: 100, supplier: ['Bodega Mayorista El Chino', true], leftover: [] }],
  ['quinua a granel a doce soles el kilo', { name: 'Quinua', unit: 'kg', price: 1200 }],
  ['pañales huggies talla m paquete de 20 a 32 soles', { name: 'Pañales talla m', brand: 'Huggies', content: '20 und', price: 3200 }],
  ['leche pura vida a 3,20', { name: 'Leche', brand: 'Pura Vida', price: 320 }],
  ['red bull 250ml a 6 soles tengo 12', { brand: 'Red Bull', content: '250 ml', price: 600, stock: 12 }],
  ['Sapolio lavavajilla limón 900 gramos a doce noventa', { name: 'Lavavajilla limón', brand: 'Sapolio', content: '900 g', price: 1290, category: ['Limpieza', false] }],
  ['yogur laive un cuarto de litro a 2.50', { name: 'Yogur', brand: 'Laive', content: '250 ml', price: 250 }],
  ['agua san luis sin gas 2.5 litros a cuatro con cincuenta vence 2027-05-30', { name: 'Agua sin gas', brand: 'San Luis', content: '2.5 L', price: 450, expiry: '2027-05-30' }],
  ['me cuesta dos ochenta lo vendo a tres cincuenta galleta morochas', { name: 'Galleta', brand: 'Morochas', price: 350, cost: 280 }],
  ['eh este gaseosa guaraná de tres litros a diez soles me lo trae alicorp', { name: 'Gaseosa', brand: 'Guaraná', content: '3 L', price: 1000, supplier: ['Alicorp', false] }],
  ['a 2.50 la gaseosa concordia de piña', { name: 'Gaseosa de piña', brand: 'Concordia', price: 250 }],
  ['atún campomar en aceite vence el diez de enero del dos mil veintisiete precio de venta seis soles', { name: 'Atún en aceite', brand: 'Campomar', price: 600, expiry: '2027-01-10' }],
  ['six pack de cerveza cristal a veintisiete soles', { name: 'Cerveza', brand: 'Cristal', content: '6 und', price: 2700 }],
  ['Galletas Charada x 6 unidades precio 3.50 Stock 20 Mínimo 5', { name: 'Galletas', brand: 'Charada', content: '6 und', price: 350, stock: 20, min: 5 }],
  ['arroz paisana bolsa de 5 kilos a veinticuatro noventa costo veintidós', { brand: 'Paisana', content: '5 kg', unit: 'und', price: 2490, cost: 2200 }],
  ['precio por kilo 4.80 lentejas a granel', { name: 'Lentejas', unit: 'kg', price: 480 }],
  ['chupetín a 20 céntimos tengo cien', { name: 'Chupetín', price: 20, stock: 100, category: ['Golosinas', false] }],
  ['menestra pallares 500 gramos a cuatro con 20 vence 03/2027', { name: 'Menestra pallares', content: '500 g', price: 420, expiry: '2027-03-31' }],
  ['leche ideal amanecer 395 gramos a tres soles con veinte céntimos proveedor gloria', { brand: 'Ideal', content: '395 g', price: 320, supplier: ['Gloria', false] }],
  ['marca la favorita aceite vegetal 900 ml a 7.50', { name: 'Aceite vegetal', brand: 'La Favorita', content: '900 ml', price: 750 }],
  ['gaseosa kola real de 3 litros a 6 soles stock 15 unidades nota la tapa es roja', { name: 'Gaseosa', brand: 'Kola Real', price: 600, stock: 15, note: 'La tapa es roja' }],
  ['jamonada razzeto 200 gramos a cinco cincuenta categoría embutidos', { name: 'Jamonada', brand: 'Razzeto', price: 550, category: ['Embutidos', true] }],
  ['caramelos halls a 1 sol 20', { name: 'Caramelos', brand: 'Halls', price: 120, leftover: [] }],
  ['harina blanca flor un kilo a 5 50 tengo 10 paquetes', { name: 'Harina', brand: 'Blanca Flor', content: '1 kg', price: 550, stock: 10 }],
  ['ehh mm detergente opal de 900 gramos a 8 soles con 90 me lo trae distribuidora don lucho stock 6', { name: 'Detergente', brand: 'Opal', price: 890, stock: 6, supplier: ['Distribuidora Don Lucho', false] }],
  ['Arroz extra. Precio: S/. 4,50. Stock: 20.', { name: 'Arroz extra', price: 450, stock: 20 }],
  ['Leche Gloria, 1 litro, cuesta 4 soles, lo vendo en 5', { name: 'Leche', price: 500, cost: 400 }],
];

describe('parseProductDictation: frases reales de bodega', () => {
  it(`tiene al menos 30 frases (${PHRASES.length})`, () => {
    expect(PHRASES.length).toBeGreaterThanOrEqual(30);
  });
  for (const [phrase, exp] of PHRASES) it(phrase, () => { check(phrase, exp); });
});

describe('parseProductDictation: confianza y avisos', () => {
  it('precio con palabra clave: confianza alta; «cuesta» solo: el precio con confianza media', () => {
    const a = parseProductDictation('galleta casino a 1.20', ctx);
    expect(a.priceCents).toEqual({ value: 120, confidence: 'alta' });
    const b = parseProductDictation('cuesta 3 soles', ctx);
    expect(b.priceCents).toEqual({ value: 300, confidence: 'media' });
    expect(b.costCents).toBeUndefined();
  });

  it('«350» del dictado se lee S/ 3.50, con confianza baja y aviso', () => {
    const d = parseProductDictation('Galleta casino a 350', ctx);
    expect(d.priceCents).toEqual({ value: 350, confidence: 'baja' });
    expect(d.warnings.join(' ')).toMatch(/revisa el monto/);
  });

  it('costo mayor que el precio: aviso y confianza baja', () => {
    const d = parseProductDictation('gaseosa oro costo 3 precio 2.50', ctx);
    expect(d.costCents?.confidence).toBe('baja');
    expect(d.warnings.join(' ')).toMatch(/mayor que el precio/);
  });

  it('vencimiento sin año: el próximo; con año ya pasado: aviso', () => {
    expect(parseProductDictation('leche gloria a 4 vence el 5 de enero', ctx).expiry).toEqual({ value: '2027-01-05', confidence: 'media' });
    expect(parseProductDictation('leche gloria a 4 vence el 30 de diciembre', ctx).expiry?.value).toBe('2026-12-30');
    const old = parseProductDictation('leche gloria a 4 vence 10/10/2025', ctx);
    expect(old.expiry?.value).toBe('2025-10-10');
    expect(old.warnings.join(' ')).toMatch(/ya pasó/);
    expect(parseProductDictation('leche a 4 vence el 31 de febrero', ctx).expiry).toBeUndefined();
  });

  it('categoría: la existente más parecida, o una nueva propuesta', () => {
    expect(guessCategory('Gaseosa', undefined, ['Gaseosas', 'Abarrotes'])?.value).toEqual({ name: 'Gaseosas', isNew: false });
    expect(guessCategory('Chocolate', undefined, ['Dulces'])?.value).toEqual({ name: 'Dulces', isNew: false });
    expect(guessCategory('Shampoo', undefined, ['Aseo personal'])?.value).toEqual({ name: 'Aseo personal', isNew: false });
    expect(guessCategory('Galleta de leche', undefined, [])?.value).toEqual({ name: 'Galletas', isNew: true });
    expect(guessCategory('Cosa rara', 'Pilsen', [])?.value).toEqual({ name: 'Licores', isNew: true });
    expect(guessCategory('Cosa rara', undefined, [])).toBeUndefined();
    // Una categoría propia del negocio que aparece en el nombre
    expect(guessCategory('Pilas AA', undefined, ['Pilas'])?.value).toEqual({ name: 'Pilas', isNew: false });
    // Dicha con «categoría»: se respeta la existente aunque la diga en singular
    expect(parseProductDictation('detergente ace a 5 categoría limpieza', ctx).category).toEqual({ value: { name: 'Limpieza', isNew: false }, confidence: 'alta' });
  });

  it('un proveedor que también es marca no se toma sin palabra clave', () => {
    const d = parseProductDictation('leche gloria a 4', ctx);
    expect(d.brand?.value).toBe('Gloria');
    expect(d.supplier).toBeUndefined();
  });

  it('marcas extra del negocio', () => {
    const d = parseProductDictation('pan chancay la espiga a 0.50', { ...ctx, brands: ['La Espiga'] });
    expect(d.brand?.value).toBe('La Espiga');
    expect(d.name?.value).toBe('Pan chancay');
  });

  it('lo que no se entiende queda aparte y nunca falla', () => {
    expect(parseProductDictation('', ctx).name).toBeUndefined();
    const d = parseProductDictation('galleta casino a 1 | dos por cinco', ctx);
    expect(d.name?.value).toBe('Galleta');
    expect(d.leftover).toEqual(['2 por 5']);
  });
});

describe('normalizeDictation', () => {
  it('números en palabras, muletillas, «punto» y «coma»', () => {
    expect(normalizeDictation('Eh, este... tres punto cincuenta')).toBe('3.50');
    expect(normalizeDictation('arroz, a 4.50. stock: 20')).toBe('arroz | a 4.50 | stock 20');
    expect(normalizeDictation('ciento veinte y treinta y cinco y dos mil veintisiete')).toBe('120 y 35 y 2027');
    expect(normalizeDictation('una galleta y un kilo')).toBe('una galleta y 1 kilo');
    expect(normalizeDictation('dos coma cinco litros')).toBe('2.5 litros');
    expect(normalizeDictation('media docena de huevos')).toBe('6 unidades de huevos');
  });
  it('dinero: soles, céntimos, «con», S/', () => {
    expect(normalizeDictation('tres soles con cincuenta')).toBe('¤3.50');
    expect(normalizeDictation('un sol veinte')).toBe('¤1.20');
    expect(normalizeDictation('3 soles 5 céntimos')).toBe('¤3.05');
    expect(normalizeDictation('cincuenta céntimos')).toBe('¤0.50');
    expect(normalizeDictation('S/3,50 soles')).toBe('¤3.50');
    expect(normalizeDictation('dos con cinco')).toBe('¤2.50');
    expect(normalizeDictation('arroz con 5 kilos')).toBe('arroz con 5 kilos');
  });
  it('contentLabel', () => {
    expect(contentLabel({ amount: 1500, unit: 'ml' })).toBe('1.5 L');
    expect(contentLabel({ amount: 750, unit: 'ml' })).toBe('750 ml');
    expect(contentLabel({ amount: 1000, unit: 'g' })).toBe('1 kg');
    expect(contentLabel({ amount: 12, unit: 'und' })).toBe('12 und');
  });
});

const product = (p: Partial<Product>): Product => ({ id: 'p1', barcode: '7751014000168', name: 'X', priceCents: 100, stock: 0, unit: 'und', active: true, minStock: 0, ...p });

describe('productFromDraft', () => {
  it('arma el alta con nombre, marca y contenido, costo, stock, mínimo, categoría y proveedor', () => {
    const d = parseProductDictation('leche gloria evaporada 400 gramos cuesta 3.20 y lo vendo a 3.80 stock 48 mínimo 12 lo trae alicorp vence el 1 de junio del 2027', ctx);
    const r = productFromDraft(d, { barcode: '7755006012344', products: [], suppliers: ctx.suppliers });
    expect(r).toEqual({
      input: { barcode: '7755006012344', name: 'Leche evaporada', brand: 'Gloria', content: '400 g', priceCents: 380, unit: 'und', active: true, stock: 48, minStock: 12, costCents: 320, category: 'Lácteos', supplierId: 's1' },
      initialStock: 48,
      expiry: '2027-06-01',
    });
  });

  it('proveedor y categoría nuevos vuelven aparte', () => {
    const d = parseProductDictation('cerveza pilsen 630 ml a 7 soles proveedor backus', ctx);
    const r = productFromDraft(d, { barcode: '123', products: [], suppliers: ctx.suppliers });
    expect(r).toMatchObject({ input: { name: 'Cerveza', brand: 'Pilsen', content: '630 ml', category: 'Licores' }, newSupplier: 'Backus', newCategory: 'Licores' });
    expect('error' in r || 'supplierId' in r.input).toBe(false);
  });

  it('granel en kg con stock decimal', () => {
    const d = parseProductDictation('arroz a granel 4.20 el kilo tengo 25.5 kilos', ctx);
    const r = productFromDraft(d, { barcode: '2000000000015', products: [], suppliers: [] });
    expect(r).toMatchObject({ input: { name: 'Arroz', unit: 'kg', priceCents: 420, stock: 25.5 }, initialStock: 25.5 });
  });

  it('valida como el alta normal: código repetido, sin nombre, sin precio, sin código', () => {
    const d = parseProductDictation('gaseosa inca kola 500 ml a 2.50', ctx);
    expect(productFromDraft(d, { barcode: '7751014000168', products: [product({ name: 'Otra' })], suppliers: [] })).toEqual({ error: 'El código 7751014000168 ya es de "Otra"' });
    expect(productFromDraft(d, { barcode: '', products: [], suppliers: [] })).toEqual({ error: 'El código y el nombre son obligatorios' });
    expect(productFromDraft(parseProductDictation('a 2.50', ctx), { barcode: '1', products: [], suppliers: [] })).toEqual({ error: 'Falta el nombre del producto' });
    expect(productFromDraft(parseProductDictation('gaseosa inca kola', ctx), { barcode: '1', products: [], suppliers: [] })).toEqual({ error: 'Falta el precio de venta' });
  });

  it('un borrador corregido a mano también sirve (stock por unidad debe ser entero)', () => {
    const d: ProductDraft = { ...parseProductDictation('galleta casino a 1', ctx) };
    d.stock = { value: 2.5, confidence: 'alta' };
    expect(productFromDraft(d, { barcode: '1', products: [], suppliers: [] })).toEqual({ error: 'El stock de un producto por unidad va en números enteros' });
    d.stock = { value: 10, confidence: 'alta' };
    d.brand = { value: 'Casino', confidence: 'alta' };
    d.name = { value: 'Galleta Casino menta', confidence: 'alta' };
    expect(productFromDraft(d, { barcode: '1', products: [], suppliers: [] })).toMatchObject({ input: { name: 'Galleta Casino menta', brand: 'Casino', stock: 10 } });
  });

  it('el nombre es solo el nombre; sin nombre dictado se usa la marca (ficha del bloque 154)', () => {
    const d = parseProductDictation('gaseosa inca kola de 500 ml a 2.50', ctx);
    expect(draftProductName(d)).toBe('Gaseosa');
    expect(draftFullName(d)).toBe('Gaseosa Inca Kola 500 ml');
    expect(draftProductName({ brand: { value: 'Gloria', confidence: 'alta' } })).toBe('Gloria');
    const r = productFromDraft(d, { barcode: '1', products: [], suppliers: [] });
    expect(r).toMatchObject({ input: { name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml' } });
    const withNote: ProductDraft = { ...d, note: { value: 'La trae el de los lunes', confidence: 'alta' } };
    expect(productFromDraft(withNote, { barcode: '1', products: [], suppliers: [] })).toMatchObject({ input: { note: 'La trae el de los lunes' } });
  });

  it('el vencimiento solo va si hay stock inicial', () => {
    const d = parseProductDictation('yogur laive a 2.50 vence el 3 de enero', ctx);
    const r = productFromDraft(d, { barcode: '1', products: [], suppliers: [] });
    expect(r).not.toHaveProperty('expiry');
  });
});

describe('codeFromScan', () => {
  it('EAN-13, EAN-8 y UPC-A quedan igual', () => {
    expect(codeFromScan('7751014000168')).toEqual({ code: '7751014000168', kind: 'ean13' });
    expect(codeFromScan(' 7751014000168\n')).toEqual({ code: '7751014000168', kind: 'ean13' });
    expect(codeFromScan('77501820')).toEqual({ code: '77501820', kind: 'ean8' });
    expect(codeFromScan('036000291452')).toEqual({ code: '036000291452', kind: 'upca' });
  });
  it('GTIN-14 con 0 adelante → EAN-13', () => {
    expect(codeFromScan('07751014000168')).toEqual({ code: '7751014000168', kind: 'gtin14' });
  });
  it('GS1 Digital Link da el GTIN', () => {
    expect(codeFromScan('https://id.gs1.org/01/07751014000168')).toEqual({ code: '7751014000168', kind: 'gs1' });
    expect(codeFromScan('https://marca.pe/producto/01/07751014000168/10/LOTE12?17=271231')).toEqual({ code: '7751014000168', kind: 'gs1' });
    expect(codeFromScan('https://qr.marca.com/01/7755006012344')).toEqual({ code: '7755006012344', kind: 'gs1' });
  });
  it('cadena GS1 con o sin paréntesis', () => {
    expect(codeFromScan('(01)07751014000168(17)271231(10)A1')).toEqual({ code: '7751014000168', kind: 'gs1' });
    expect(codeFromScan('010775101400016817271231')).toEqual({ code: '7751014000168', kind: 'gs1' });
  });
  it('otro QR: código interno; si es enlace, con aviso', () => {
    expect(codeFromScan('PROD-00123')).toEqual({ code: 'PROD-00123', kind: 'interno' });
    const url = codeFromScan('https://www.marca.pe/promo');
    expect(url).toMatchObject({ code: 'https://www.marca.pe/promo', kind: 'interno' });
    expect('warning' in url && url.warning).toMatch(/enlace/);
    // Un Digital Link con GTIN que no cuadra no se toma como GTIN
    expect(codeFromScan('https://id.gs1.org/01/07751014000169')).toMatchObject({ kind: 'interno' });
  });
  it('dígito verificador malo: interno con aviso; vacío o enorme: error', () => {
    const bad = codeFromScan('7751014000169');
    expect(bad).toMatchObject({ code: '7751014000169', kind: 'interno' });
    expect('warning' in bad && bad.warning).toMatch(/verificador/);
    expect(codeFromScan('12345')).toEqual({ code: '12345', kind: 'interno' });
    expect(codeFromScan('   ')).toEqual({ error: 'No se leyó ningún código' });
    expect(codeFromScan('x'.repeat(201))).toHaveProperty('error');
  });
});
