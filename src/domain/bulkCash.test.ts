import { describe, expect, it } from 'vitest';
import { bulkConflict, cartReducer, lineTotal } from './cart';
import { parseCart, refreshCart, serializeCart } from './cartStorage';
import { sellByAmount, sellByPortion, sellByWeight, type BulkSelling } from './bulk';
import { buildBulk, bulkDraftFrom, addPortionDraft } from './bulkDraft';
import { BULK_LAST_KEY, bulkGridProducts, bulkOptions, bulkPreview, keypadPress, parseLastUsed, rememberUsed, type KeypadKey } from './bulkCash';
import { withPromotions } from './promotions';
import type { CartLine, Product } from './types';

const bulk: BulkSelling = {
  byWeight: true,
  byAmount: true,
  stockControl: 'approx',
  minAmountCents: 20,
  portions: [
    { id: 'p1', name: 'Atado chico', priceCents: 50, grams: 150, pieces: 3 },
    { id: 'p2', name: 'Atado grande', priceCents: 100, grams: 320 },
  ],
};

const apio: Product = { id: 'apio', barcode: 'A-1', name: 'Apio', priceCents: 300, unit: 'kg', stock: 10, minStock: 0, active: true, bulk };
const queso: Product = { id: 'queso', barcode: 'Q-1', name: 'Queso', priceCents: 1200, unit: 'kg', stock: 5, minStock: 0, active: true };
const gaseosa: Product = { id: 'gas', barcode: 'G-1', name: 'Gaseosa', priceCents: 350, unit: 'und', stock: 5, minStock: 0, active: true };

const sp = (t: string | undefined) => (t ?? '').replace(/ /g, ' ');

function type(text: string, keys: KeypadKey[], mode: 'kg' | 'money' | 'count') {
  return keys.reduce((t, k) => keypadPress(t, k, mode), text);
}

describe('Granel en la Caja: cuadrícula y formas', () => {
  it('la cuadrícula trae solo productos en kg activos, los usados hace poco primero y filtra por nombre', () => {
    const a = { ...apio, id: 'a', name: 'Aji' };
    const off = { ...queso, id: 'off', name: 'Carne', active: false };
    const all = [gaseosa, queso, apio, a, off];
    expect(bulkGridProducts(all).map((p) => p.name)).toEqual(['Aji', 'Apio', 'Queso']);
    expect(bulkGridProducts(all, ['queso']).map((p) => p.name)).toEqual(['Queso', 'Aji', 'Apio']);
    expect(bulkGridProducts(all, [], 'qu').map((p) => p.name)).toEqual(['Queso']);
  });

  it('las formas permitidas salen en orden y la última usada va primero', () => {
    expect(bulkOptions(apio).map((o) => o.key)).toEqual(['weight', 'amount', 'portion:p1', 'portion:p2']);
    expect(bulkOptions(apio, 'portion:p2').map((o) => o.key)).toEqual(['portion:p2', 'weight', 'amount', 'portion:p1']);
    expect(bulkOptions(apio, 'weight')[0].key).toBe('weight');
    // Un kg sin datos de granel se vende por peso; un producto por unidad no tiene formas.
    expect(bulkOptions(queso).map((o) => o.key)).toEqual(['weight']);
    expect(bulkOptions(gaseosa)).toEqual([]);
    expect(bulkOptions(apio).find((o) => o.key === 'portion:p1')).toMatchObject({ label: expect.stringContaining('Atado chico'), detail: '≈ 3 unidades · 150 g' });
  });

  it('lo último usado se guarda, se limita y un dato dañado no rompe', () => {
    let last = parseLastUsed(null);
    expect(last).toEqual({ recent: [], forms: {} });
    last = rememberUsed(last, 'apio', 'amount');
    last = rememberUsed(last, 'queso', 'weight');
    last = rememberUsed(last, 'apio', 'portion:p1');
    expect(last.recent).toEqual(['apio', 'queso']);
    expect(last.forms).toEqual({ apio: 'portion:p1', queso: 'weight' });
    expect(parseLastUsed(JSON.stringify(last))).toEqual(last);
    expect(parseLastUsed('{no es json')).toEqual({ recent: [], forms: {} });
    expect(BULK_LAST_KEY).toBe('pos-app/bulk-last');
    for (let i = 0; i < 40; i++) last = rememberUsed(last, `p${i}`, 'weight');
    expect(last.recent).toHaveLength(24);
  });
});

describe('Granel en la Caja: teclado numérico', () => {
  it('escribe sin ceros de más y respeta los decimales de cada modo', () => {
    expect(type('', ['0', '0', '5'], 'kg')).toBe('5');
    expect(type('', ['.', '7', '5', '0', '9'], 'kg')).toBe('0.750');
    expect(type('', ['1', '.', '2', '5', '9'], 'money')).toBe('1.25');
    expect(type('', ['.', '3'], 'count')).toBe('3');
    expect(type('', ['1', '.', '.', '5'], 'kg')).toBe('1.5');
    expect(type('12', ['back'], 'kg')).toBe('1');
    expect(type('12', ['clear'], 'kg')).toBe('');
    expect(type('12345678', ['9'], 'kg')).toBe('12345678');
  });
});

describe('Granel en la Caja: lo que se muestra al elegir cada forma', () => {
  it('por peso: gramos y total', () => {
    const p = bulkPreview(apio, { form: 'weight' }, '0.750');
    expect(p.error).toBe(false);
    expect(p.sale).toMatchObject({ form: 'weight', quantity: 0.75, totalCents: 225, grams: 750 });
    expect(sp(p.text)).toBe('750 g de Apio = S/ 2.25');
    expect(bulkPreview(apio, { form: 'weight' }, '').text).toMatch(/Escribe el peso/);
  });

  it('por monto: «S/ 2.00 de queso = 167 g», cobrando el monto exacto', () => {
    const q = { ...queso, bulk: { ...bulk, minAmountCents: undefined } as BulkSelling };
    const p = bulkPreview(q, { form: 'amount' }, '2');
    expect(p.sale).toMatchObject({ form: 'amount', grams: 167, quantity: 0.167, totalCents: 200 });
    expect(sp(p.text)).toBe('S/ 2.00 de Queso = 167 g');
    expect(bulkPreview(q, { form: 'amount' }, '').text).toMatch(/cuánto quiere gastar/);
    expect(bulkPreview(q, { form: 'amount' }, '0').error).toBe(true);
    // Monto mínimo del producto.
    const min = bulkPreview(apio, { form: 'amount' }, '0.10');
    expect(min.sale).toBeNull();
    expect(min.error).toBe(true);
    expect(min.text).toMatch(/monto mínimo/);
  });

  it('por porción: «Atado chico ≈ 3 unidades» y varias porciones suman', () => {
    const one = bulkPreview(apio, { form: 'portion', portionId: 'p1' }, '');
    expect(one.sale).toMatchObject({ form: 'portion', totalCents: 50, grams: 150, count: 1 });
    expect(sp(one.text)).toBe('Atado chico ≈ 3 unidades de Apio = S/ 0.50');
    const three = bulkPreview(apio, { form: 'portion', portionId: 'p1' }, '3');
    expect(three.sale).toMatchObject({ totalCents: 150, grams: 450, quantity: 0.45 });
    expect(sp(three.text)).toBe('3 × Atado chico ≈ 9 unidades de Apio = S/ 1.50');
    expect(bulkPreview(apio, { form: 'portion', portionId: 'zz' }, '1').error).toBe(true);
    expect(bulkPreview(apio, { form: 'portion', portionId: 'p1' }, '0').error).toBe(true);
  });

  it('una forma que el producto no permite no se puede calcular', () => {
    expect(bulkPreview(queso, { form: 'amount' }, '2')).toMatchObject({ sale: null, error: true });
  });
});

describe('Granel en la Caja: carrito', () => {
  const sale = (p: Product) => {
    const r = sellByAmount(p, 100);
    if ('error' in r) throw new Error(r.error);
    return r;
  };

  it('agrega por monto con el total exacto y lo cuenta en el carrito', () => {
    const lines = cartReducer([], { type: 'addBulk', product: apio, sale: sale(apio) });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ productId: 'apio', unit: 'kg', quantity: 0.333, bulk: { form: 'amount', amountCents: 100 } });
    // 0.333 kg × 3.00 = 0.999 → 100 si se recalculara; por monto el total es el dicho.
    expect(lineTotal(lines[0])).toBe(100);
  });

  it('otro monto del mismo producto se suma y se recalcula; otra forma no se mezcla', () => {
    let lines = cartReducer([], { type: 'addBulk', product: apio, sale: sale(apio) });
    lines = cartReducer(lines, { type: 'addBulk', product: apio, sale: sale(apio) });
    expect(lines).toHaveLength(1);
    expect(lines[0].bulk).toMatchObject({ form: 'amount', amountCents: 200 });
    expect(lines[0].quantity).toBe(0.667);
    const portion = sellByPortion(apio, 'p1', 1);
    if ('error' in portion) throw new Error(portion.error);
    expect(bulkConflict(lines, apio, portion)).toMatch(/otra forma/);
    expect(cartReducer(lines, { type: 'addBulk', product: apio, sale: portion })).toBe(lines);
    // Un peso suelto sobre un monto tampoco se mezcla.
    const weight = sellByWeight(apio, 0.5);
    if ('error' in weight) throw new Error(weight.error);
    expect(bulkConflict(lines, apio, weight)).toMatch(/por monto/);
  });

  it('las porciones iguales suman la cantidad; el peso se suma al peso', () => {
    const p1 = sellByPortion(apio, 'p1', 1);
    if ('error' in p1) throw new Error(p1.error);
    let lines = cartReducer([], { type: 'addBulk', product: apio, sale: p1 });
    lines = cartReducer(lines, { type: 'addBulk', product: apio, sale: p1 });
    expect(lines[0].bulk).toMatchObject({ form: 'portion', portionId: 'p1', count: 2, amountCents: 100 });
    expect(sp(lines[0].bulk?.text)).toBe('2 × Atado chico ≈ 6 unidades de Apio = S/ 1.00');
    expect(lines[0].quantity).toBe(0.3);
    const w1 = sellByWeight(apio, 0.5);
    if ('error' in w1) throw new Error(w1.error);
    let kg = cartReducer([], { type: 'addBulk', product: apio, sale: w1 });
    kg = cartReducer(kg, { type: 'addBulk', product: apio, sale: w1 });
    expect(kg[0]).toMatchObject({ quantity: 1, bulk: { form: 'weight', amountCents: 300 } });
  });

  it('escribir otro peso en una línea por monto la deja por peso; escanear no la mezcla', () => {
    const lines = cartReducer([], { type: 'addBulk', product: apio, sale: sale(apio) });
    const edited = cartReducer(lines, { type: 'setQty', productId: 'apio', quantity: 2 });
    expect(edited[0].bulk).toMatchObject({ form: 'weight', amountCents: 600 });
    expect(lineTotal(edited[0])).toBe(600);
    expect(cartReducer(lines, { type: 'scan', product: apio, quantity: 1 })).toBe(lines);
  });

  it('por monto o porción no hay promoción ni precio por mayor', () => {
    const wholesale = [{ minQty: 1, priceCents: 200 }];
    const line: CartLine = { ...cartReducer([], { type: 'addBulk', product: apio, sale: sale(apio) })[0], wholesale };
    expect(withPromotions([line], [], '2026-12-18')[0].discount).toBeUndefined();
  });

  it('el carrito guardado conserva la forma y se recalcula con el producto de hoy', () => {
    const lines = cartReducer([], { type: 'addBulk', product: apio, sale: sale(apio) });
    const back = parseCart(serializeCart(lines));
    expect(back[0].bulk).toEqual(lines[0].bulk);
    // El apio sube a S/ 4.00 el kg: 100 céntimos alcanzan para 250 g.
    const r = refreshCart(back, [{ ...apio, priceCents: 400 }]);
    expect(r.lines[0].quantity).toBe(0.25);
    expect(r.lines[0].bulk).toMatchObject({ form: 'amount', amountCents: 100 });
    expect(r.notes.join(' ')).toMatch(/cambió de precio/);
    // Si ya no se vende por monto, la línea se quita con aviso.
    const off = refreshCart(back, [{ ...apio, bulk: { ...bulk, byAmount: false } }]);
    expect(off.lines).toEqual([]);
    expect(off.notes.join(' ')).toMatch(/no se vende por monto/);
    // Un dato dañado de granel deja la línea como peso.
    const bad = parseCart(JSON.stringify({ v: 1, lines: [{ ...lines[0], bulk: { form: 'raro' } }] }));
    expect(bad[0].bulk).toBeUndefined();
  });
});

describe('Granel: formulario del producto', () => {
  it('un kg sin datos es «por peso, stock exacto»; por unidad no tiene formas', () => {
    expect(bulkDraftFrom(queso)).toMatchObject({ byWeight: true, byAmount: false, stockControl: 'exact', portions: [] });
    expect(bulkDraftFrom(gaseosa).portions).toEqual([]);
  });

  it('del producto al formulario y de vuelta, validado', () => {
    const draft = bulkDraftFrom(apio);
    expect(draft.portions[0]).toMatchObject({ id: 'p1', name: 'Atado chico', price: '0.50', grams: '150', pieces: '3' });
    expect(draft.minAmount).toBe('0.20');
    const r = buildBulk(draft);
    expect(r).toEqual({ bulk });
  });

  it('avisa lo que falta antes de guardar', () => {
    const d = bulkDraftFrom(queso);
    expect(buildBulk({ ...d, byWeight: false })).toEqual({ error: 'Elige al menos una forma de venta: peso, monto o una porción' });
    const withPortion = addPortionDraft(d);
    expect(withPortion.portions).toHaveLength(1);
    expect(buildBulk(withPortion)).toEqual({ error: 'Cada porción necesita un nombre' });
    const named = { ...withPortion, portions: [{ ...withPortion.portions[0], name: 'Lonja', price: 'abc', grams: '100' }] };
    expect(buildBulk(named)).toEqual({ error: 'El precio de "Lonja" no es válido' });
    const ok = { ...withPortion, minAmount: '0.50', portions: [{ ...withPortion.portions[0], name: 'Lonja', price: '1.50', grams: '100', pieces: '' }] };
    expect(buildBulk(ok)).toEqual({ bulk: { byWeight: true, byAmount: false, stockControl: 'exact', minAmountCents: 50, portions: [{ id: 'p1', name: 'Lonja', priceCents: 150, grams: 100 }] } });
    // Máximo de porciones: el botón de agregar deja de agregar.
    let full = d;
    for (let i = 0; i < 12; i++) full = addPortionDraft(full);
    expect(full.portions).toHaveLength(8);
    expect(new Set(full.portions.map((x) => x.id)).size).toBe(8);
  });
});
