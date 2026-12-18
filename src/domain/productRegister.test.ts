import { describe, expect, it } from 'vitest';
import { internalEAN13 } from './barcode';
import {
  afterSave,
  appendDictation,
  applyDictation,
  backToDictation,
  duplicateHints,
  editField,
  initialRegisterState,
  nameSimilarity,
  nextInternalCode,
  planSave,
  resetItem,
  scanCode,
  sessionCountText,
  setTranscript,
  skipDictation,
  speechErrorText,
  speechText,
  withoutCode,
  type RegisterState,
} from './productRegister';
import type { Product } from './types';

const P = (over: Partial<Product> & { id: string; barcode: string; name: string }): Product => ({
  priceCents: 100, stock: 0, unit: 'und', active: true, minStock: 0, ...over,
});

const products: Product[] = [
  P({ id: 'p1', barcode: '7751271001236', name: 'Gaseosa Inca Kola 500 ml', priceCents: 350, category: 'Bebidas', stock: 12 }),
  P({ id: 'p2', barcode: internalEAN13(7), name: 'Pan francés', priceCents: 20, altBarcodes: ['ALT-PAN'] }),
  P({ id: 'p3', barcode: '7750000000014', name: 'Leche Gloria azul 400 g', priceCents: 450, category: 'Lácteos', supplierId: 's1', costCents: 380 }),
];
const suppliers = [{ id: 's1', name: 'Distribuidora Lindley' }];
const ctx = { categories: ['Bebidas', 'Lácteos', 'Abarrotes'], suppliers, today: '2026-12-18' };
const saveCtx = { products, suppliers, canReceive: true, canChangePrice: true };

/** Escanea un código nuevo, dicta y llena la plantilla. */
function dictated(text: string, code = '7750885001236'): RegisterState {
  let s = scanCode(initialRegisterState(), code, products, suppliers);
  s = setTranscript(s, text);
  return applyDictation(s, ctx);
}

describe('registrar productos: el paso a paso', () => {
  it('un código nuevo pasa a dictar; uno que ya existe abre ese producto para completarlo', () => {
    const s = scanCode(initialRegisterState(), ' 7750885001236 ', products, suppliers);
    expect(s.step).toBe('dictar');
    expect(s.barcode).toBe('7750885001236');
    expect(s.editingId).toBeUndefined();

    const e = scanCode(initialRegisterState(), '7750000000014', products, suppliers);
    expect(e.step).toBe('revisar');
    expect(e.editingId).toBe('p3');
    expect(e.form).toMatchObject({ name: 'Leche Gloria azul 400 g', price: '4.50', cost: '3.80', category: 'Lácteos', supplier: 'Distribuidora Lindley' });
    // Un código extra también encuentra el producto.
    expect(scanCode(initialRegisterState(), 'ALT-PAN', products, suppliers).editingId).toBe('p2');
  });

  it('un QR con GS1 Digital Link da el GTIN; un QR que es un enlace queda como código interno con aviso; vacío es error', () => {
    const gs1 = scanCode(initialRegisterState(), 'https://id.gs1.org/01/07751271001236', products, suppliers);
    expect(gs1.barcode).toBe('7751271001236');
    expect(gs1.editingId).toBe('p1'); // el GTIN de 14 con 0 adelante es el EAN-13 del catálogo
    const url = scanCode(initialRegisterState(), 'https://tienda.pe/p/123', products, suppliers);
    expect(url.step).toBe('dictar');
    expect(url.scanWarning).toBeTruthy();
    const empty = scanCode(initialRegisterState(), '   ', products, suppliers);
    expect(empty.step).toBe('escanear');
    expect(empty.error).toBeTruthy();
  });

  it('«sin código» asigna el siguiente EAN-13 interno libre', () => {
    expect(nextInternalCode(products)).toBe(internalEAN13(8));
    expect(nextInternalCode([])).toBe(internalEAN13(1));
    const s = withoutCode(initialRegisterState(), products);
    expect(s).toMatchObject({ step: 'dictar', barcode: internalEAN13(8), codeSource: 'interno' });
  });

  it('el dictado llena la plantilla con la confianza de cada campo', () => {
    const s = dictated('gaseosa coca cola de 500 ml me cuesta 2.80 y la vendo a 3.50 tengo 24 proveedor distribuidora lindley');
    expect(s.step).toBe('revisar');
    expect(s.form.name).toBe('Gaseosa');
    expect(s.form.brand).toMatch(/coca.cola/i);
    expect(s.form.content).toBe('500 ml');
    expect(s.form.price).toBe('3.50');
    expect(s.form.cost).toBe('2.80');
    expect(s.form.stock).toBe('24');
    expect(s.form.supplier).toBe('Distribuidora Lindley');
    expect(s.form.category).toBe('Bebidas');
    expect(s.marks.price).toBe('alta');
    expect(s.marks.cost).toBe('alta');
    expect(['alta', 'media', 'baja']).toContain(s.marks.name);
  });

  it('sin texto no llena nada y pide dictar; «Escribir a mano» pasa a la plantilla vacía', () => {
    const s = scanCode(initialRegisterState(), '7750885001236', products, suppliers);
    expect(applyDictation(s, ctx).error).toMatch(/Dicta o escribe/);
    expect(applyDictation(s, ctx).step).toBe('dictar');
    const manual = skipDictation(s);
    expect(manual.step).toBe('revisar');
    expect(manual.form.name).toBe('');
  });

  it('lo que se dicta después reemplaza solo lo dicho; lo corregido a mano queda marcado', () => {
    let s = dictated('arroz costeño de 1 kg a 4.20');
    s = editField(s, 'category', 'Abarrotes');
    expect(s.marks.category).toBe('editado');
    s = backToDictation(s);
    expect(s.step).toBe('dictar');
    s = applyDictation(setTranscript(s, 'tengo 30'), ctx);
    expect(s.form.stock).toBe('30');
    expect(s.form.price).toBe('4.20'); // no se dijo de nuevo: queda
    expect(s.form.category).toBe('Abarrotes');
    expect(s.marks.category).toBe('editado');
  });

  it('en un producto existente el dictado no toca el stock ni la unidad', () => {
    let s = scanCode(initialRegisterState(), '7750000000014', products, suppliers);
    s = applyDictation(setTranscript(s, 'cuesta 3.90 y lo vendo a 4.80 tengo 50 a granel'), ctx);
    expect(s.form.price).toBe('4.80');
    expect(s.form.stock).toBe('0'); // el stock del producto (no cambia al editar)
    expect(s.form.unit).toBe('und');
  });

  it('guardar vuelve al escáner y suma al contador; cancelar no suma', () => {
    let s = dictated('galleta soda field a 1.20');
    s = afterSave(s, { id: 'n1', name: 'Galleta soda Field' });
    expect(s.step).toBe('escanear');
    expect(s.barcode).toBe('');
    expect(s.form.name).toBe('');
    expect(s.saved).toEqual([{ id: 'n1', name: 'Galleta soda Field', isNew: true }]);
    let e = scanCode(s, '7750000000014', products, suppliers);
    e = afterSave(e, { id: 'p3', name: 'Leche Gloria azul 400 g' });
    expect(e.saved.map((x) => x.isNew)).toEqual([true, false]);
    expect(sessionCountText(e.saved)).toBe('2 productos registrados (1 nuevo, 1 completado)');
    expect(sessionCountText([])).toMatch(/Todavía no/);
    expect(sessionCountText([{ id: 'a', name: 'A', isNew: true }])).toBe('1 producto registrado');
    expect(resetItem(scanCode(e, '7750885001236', products, suppliers))).toMatchObject({ step: 'escanear', saved: e.saved });
  });
});

describe('registrar productos: posibles duplicados', () => {
  it('parecido de nombres', () => {
    expect(nameSimilarity('Inca Kola 500 ml', 'Gaseosa Inca Kola 500 ml')).toBe(1);
    expect(nameSimilarity('Gaseosa Inca Kola 1.5 L', 'Gaseosa Inca Kola 500 ml')).toBeLessThan(0.75);
    expect(nameSimilarity('Arroz', 'Arroz Costeño')).toBeLessThan(0.75); // una sola palabra no alcanza
    expect(nameSimilarity('', 'Arroz')).toBe(0);
  });

  it('avisa el nombre igual o parecido y el mismo código; no se avisa a sí mismo', () => {
    const s = dictated('inca kola de 500 ml a 3.50');
    const hints = duplicateHints(s, products);
    expect(hints).toHaveLength(1);
    expect(hints[0]).toMatchObject({ reason: 'nombre' });
    expect(hints[0].product.id).toBe('p1');
    expect(duplicateHints({ ...s, form: { ...s.form, name: 'PAN FRANCES' } }, products)[0].text).toMatch(/^Ya existe «Pan francés»/);
    // Un código interno que choca con otro producto.
    expect(duplicateHints({ barcode: 'ALT-PAN', form: { ...s.form, name: 'Bolsa' } }, products)).toMatchObject([{ reason: 'codigo' }]);
    // El producto abierto no es duplicado de sí mismo.
    const e = scanCode(initialRegisterState(), '7751271001236', products, suppliers);
    expect(duplicateHints(e, products)).toEqual([]);
    expect(duplicateHints({ ...s, form: { ...s.form, name: 'Detergente Ace 1 kg' } }, products)).toEqual([]);
  });
});

describe('registrar productos: guardar', () => {
  it('alta con proveedor existente y stock inicial', () => {
    const plan = planSave(dictated('gaseosa coca cola de 500 ml me cuesta 2.80 y la vendo a 3.50 tengo 24 proveedor distribuidora lindley'), saveCtx);
    if (!('kind' in plan) || plan.kind !== 'create') throw new Error(JSON.stringify(plan));
    expect(plan.input).toMatchObject({ barcode: '7750885001236', priceCents: 350, costCents: 280, stock: 24, supplierId: 's1', category: 'Bebidas', unit: 'und', active: true });
    expect(plan.receipt).toBeUndefined();
    expect(plan.newSupplier).toBeUndefined();
  });

  it('marca, contenido y nota van a su campo de la ficha, no dentro del nombre', () => {
    const s = editField(dictated('gaseosa coca cola de 500 ml a 3.50 tengo 24'), 'note', 'La trae el de los lunes');
    const plan = planSave(s, saveCtx);
    if (!('kind' in plan) || plan.kind !== 'create') throw new Error(JSON.stringify(plan));
    expect(plan.input.name).toBe('Gaseosa');
    expect(plan.input).toMatchObject({ brand: expect.stringMatching(/coca.cola/i), content: '500 ml', note: 'La trae el de los lunes' });
    expect(plan.notices.join(' ')).not.toMatch(/nota/i);
    // Al editar un producto existente, borrar la marca la quita.
    const open = scanCode(initialRegisterState(), '7751271001236', [P({ id: 'z', barcode: '7751271001236', name: 'Detergente', brand: 'Ace', content: '1 kg' })], suppliers);
    expect(open.form).toMatchObject({ brand: 'Ace', content: '1 kg' });
    const plan2 = planSave(editField(open, 'brand', ''), { ...saveCtx, products: [P({ id: 'z', barcode: '7751271001236', name: 'Detergente', brand: 'Ace', content: '1 kg' })] });
    if (!('kind' in plan2) || plan2.kind !== 'update') throw new Error(JSON.stringify(plan2));
    expect(plan2.input.brand).toBeUndefined();
    expect(plan2.input.content).toBe('1 kg');
  });

  it('un proveedor nuevo se pide crear; después el mismo plan lo usa', () => {
    const s = editField(dictated('galleta soda field a 1.20'), 'supplier', 'Molitalia');
    const plan = planSave(s, saveCtx);
    expect(plan).toMatchObject({ kind: 'create', newSupplier: 'Molitalia' });
    const again = planSave(s, { ...saveCtx, suppliers: [...suppliers, { id: 's2', name: 'Molitalia' }] });
    expect(again).toMatchObject({ kind: 'create', input: { supplierId: 's2' } });
    expect('newSupplier' in again).toBe(false);
  });

  it('con vencimiento, el stock entra como recepción con fecha (en la nube, sin fecha y con aviso)', () => {
    let s = dictated('yogurt gloria fresa de 1 litro a 6.50 tengo 6');
    s = editField(s, 'expiry', '2027-03-15');
    const local = planSave(s, saveCtx);
    expect(local).toMatchObject({ kind: 'create', input: { stock: 0 }, receipt: { quantity: 6, expiresOn: '2027-03-15' } });
    const cloud = planSave(s, { ...saveCtx, canReceive: false });
    expect(cloud).toMatchObject({ kind: 'create', input: { stock: 6 } });
    if ('kind' in cloud) expect(cloud.notices.join(' ')).toMatch(/nube/);
  });

  it('errores claros: sin código, sin nombre, sin precio, precio o stock que no se entiende, código repetido', () => {
    const base = dictated('galleta soda field a 1.20');
    expect(planSave({ ...base, barcode: '' }, saveCtx)).toEqual({ error: 'Primero escanea el código o toca «Sin código»' });
    expect(planSave(editField(base, 'name', ' '), saveCtx)).toEqual({ error: 'Falta el nombre del producto' });
    expect(planSave(editField(base, 'price', ''), saveCtx)).toEqual({ error: 'Falta el precio de venta' });
    expect(planSave(editField(base, 'price', 'tres'), saveCtx)).toMatchObject({ error: expect.stringMatching(/precio no se entiende/) });
    expect(planSave(editField(base, 'stock', '2.5'), saveCtx)).toMatchObject({ error: expect.stringMatching(/enteros/) });
    expect(planSave(editField(base, 'expiry', '2027-02-31'), saveCtx)).toMatchObject({ error: expect.stringMatching(/vencimiento/) });
    expect(planSave({ ...base, barcode: 'ALT-PAN' }, saveCtx)).toMatchObject({ error: expect.stringMatching(/ya es de "Pan francés"/) });
  });

  it('granel por kilo acepta stock con decimales', () => {
    let s = dictated('azúcar rubia a granel el kilo a 4.20');
    s = editField(s, 'stock', '12.5');
    expect(s.form.unit).toBe('kg');
    expect(planSave(s, saveCtx)).toMatchObject({ kind: 'create', input: { unit: 'kg', stock: 12.5 } });
  });

  it('completar un producto existente lo edita (sin tocar el stock); cambiar el precio pide el permiso', () => {
    let s = scanCode(initialRegisterState(), '7751271001236', products, suppliers);
    s = editField(s, 'cost', '2.70');
    s = editField(s, 'minStock', '6');
    const plan = planSave(s, saveCtx);
    expect(plan).toMatchObject({ kind: 'update', input: { id: 'p1', barcode: '7751271001236', costCents: 270, minStock: 6, priceCents: 350, category: 'Bebidas' } });
    if ('kind' in plan) expect('stock' in plan.input).toBe(false);
    const price = editField(s, 'price', '3.80');
    expect(planSave(price, { ...saveCtx, canChangePrice: false })).toEqual({ error: 'Cambiar el precio pide el permiso «Cambiar precios»' });
    expect(planSave(price, saveCtx)).toMatchObject({ kind: 'update', input: { priceCents: 380 } });
    // Borrar el proveedor de la plantilla lo quita.
    const noSup = planSave(editField(scanCode(initialRegisterState(), '7750000000014', products, suppliers), 'supplier', ''), saveCtx);
    if ('kind' in noSup) expect(noSup.input.supplierId).toBeUndefined();
    expect(planSave(s, { ...saveCtx, products: products.filter((p) => p.id !== 'p1') })).toMatchObject({ error: expect.stringMatching(/ya no existe/) });
  });
});

describe('registrar productos: reconocimiento de voz', () => {
  it('junta lo firme y lo parcial, y agrega tandas', () => {
    expect(speechText([{ transcript: 'gaseosa inca kola', isFinal: true }, { transcript: ' de 500 ', isFinal: true }, { transcript: 'a tres', isFinal: false }])).toEqual({ final: 'gaseosa inca kola de 500', interim: 'a tres' });
    expect(speechText([])).toEqual({ final: '', interim: '' });
    expect(appendDictation('gaseosa', 'a 3.50')).toBe('gaseosa a 3.50');
    expect(appendDictation('', ' a 3.50 ')).toBe('a 3.50');
    expect(appendDictation('gaseosa ', '')).toBe('gaseosa');
  });

  it('errores en español; «aborted» (lo paró la persona) no muestra nada', () => {
    expect(speechErrorText('not-allowed')).toMatch(/micrófono/);
    expect(speechErrorText('network')).toMatch(/internet/);
    expect(speechErrorText('aborted')).toBe('');
    expect(speechErrorText('raro')).toMatch(/raro/);
  });
});
