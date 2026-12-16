import { describe, expect, it } from 'vitest';
import { gs1CheckDigit, internalEAN13, isValidGS1 } from './barcode';
import { cartReducer, cartTotals } from './cart';
import { idRequired, isValidRUC, validateCustomer, validateDoc } from './customer';
import { formatPEN, parsePEN, splitIGV } from './money';
import { buildSinglePayment, quickCashOptions } from './payment';
import type { Product } from './types';

const p = (id: string, priceCents: number, stock = 10): Product => ({ id, barcode: id, name: id, priceCents, stock, unit: 'und', active: true, minStock: 0 });

describe('carrito', () => {
  it('suma cantidades al escanear el mismo producto y lo sube arriba', () => {
    let c = cartReducer([], { type: 'scan', product: p('a', 100) });
    c = cartReducer(c, { type: 'scan', product: p('b', 250) });
    c = cartReducer(c, { type: 'scan', product: p('a', 100) });
    expect(c.map((l) => [l.productId, l.quantity])).toEqual([['a', 2], ['b', 1]]);
  });
  it('quita la línea si la cantidad llega a 0', () => {
    const c = cartReducer(cartReducer([], { type: 'scan', product: p('a', 100) }), { type: 'setQty', productId: 'a', quantity: 0 });
    expect(c).toEqual([]);
  });
  it('calcula total e IGV incluido', () => {
    const t = cartTotals([{ unitPriceCents: 1180, quantity: 1 }, { unitPriceCents: 390, quantity: 3 }]);
    expect(t.totalCents).toBe(2350);
    expect(t.subtotalCents + t.taxCents).toBe(2350);
    expect(t.items).toBe(4);
  });
});

describe('dinero', () => {
  it('separa IGV 18%', () => expect(splitIGV(11800)).toEqual({ subtotalCents: 10000, taxCents: 1800 }));
  it('parsea montos', () => {
    expect(parsePEN('12,5')).toBe(1250);
    expect(parsePEN('S/ 20')).toBe(2000);
    expect(parsePEN('abc')).toBeNull();
  });
  it('formatea en soles', () => expect(formatPEN(1250)).toMatch(/12[.,]50/));
});

describe('documentos', () => {
  it('valida DNI', () => {
    expect(validateDoc('DNI', '12345678')).toBeNull();
    expect(validateDoc('DNI', '1234567')).not.toBeNull();
  });
  it('valida RUC con dígito verificador', () => {
    expect(isValidRUC('20100070970')).toBe(true);
    expect(isValidRUC('20100070971')).toBe(false);
  });
  it('exige documento y nombre sobre S/ 700', () => {
    expect(idRequired(70000)).toBe(false);
    expect(idRequired(70001)).toBe(true);
    expect(validateCustomer(null, 80000)).not.toBeNull();
    expect(validateCustomer({ docType: 'DNI', docNumber: '12345678' }, 80000)).not.toBeNull();
    expect(validateCustomer({ docType: 'DNI', docNumber: '12345678', name: 'Ana Pérez' }, 80000)).toBeNull();
    expect(validateCustomer(null, 5000)).toBeNull();
  });
});

describe('pagos', () => {
  it('calcula vuelto en efectivo', () => {
    expect(buildSinglePayment('efectivo', 1750, { receivedCents: 2000 })).toMatchObject({ amountCents: 1750, changeCents: 250 });
    expect(() => buildSinglePayment('efectivo', 1750, { receivedCents: 1000 })).toThrow();
  });
  it('sugiere billetes', () => expect(quickCashOptions(1750)).toEqual([1750, 2000, 5000, 10000, 20000]));
});

describe('códigos de barras', () => {
  it('genera EAN-13 internos válidos', () => {
    expect(isValidGS1(internalEAN13(1))).toBe(true);
    expect(gs1CheckDigit('750103131130')).toBe(9);
  });
});
