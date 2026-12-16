import { describe, expect, it } from 'vitest';
import { countAdjustment, receiptNote, receiptProblem, receiptReducer, receiptUnits } from './inventory';
import type { Product } from './types';

const p = (id: string, stock = 5): Product => ({ id, barcode: id, name: id, priceCents: 100, stock, unit: 'und', active: true, minStock: 0 });

describe('hoja de recepción', () => {
  it('suma al reescanear y guarda el stock previo', () => {
    let l = receiptReducer([], { type: 'scan', product: p('a', 3) });
    l = receiptReducer(l, { type: 'scan', product: p('b') });
    l = receiptReducer(l, { type: 'scan', product: p('a', 3), quantity: 12 });
    expect(l.map((x) => [x.productId, x.quantity, x.stockBefore])).toEqual([['a', 13, 3], ['b', 1, 5]]);
    expect(receiptUnits(l)).toBe(14);
  });
  it('valida antes de confirmar', () => {
    expect(receiptProblem([])).toMatch(/vacía/);
    expect(receiptProblem([{ quantity: 1.5 }])).toMatch(/enteros/);
    expect(receiptProblem([{ quantity: 2 }])).toBeNull();
  });
  it('arma la nota del kardex', () => {
    expect(receiptNote(' Distribuidora Sur ', 'G001-123')).toBe('Recepción · Distribuidora Sur · doc. G001-123');
    expect(receiptNote()).toBe('Recepción');
  });
});

describe('ajuste por conteo', () => {
  it('calcula la diferencia con motivo obligatorio', () => {
    expect(countAdjustment(10, 7, 'merma')).toEqual({ diff: -3 });
    expect(countAdjustment(10, 12, '')).toHaveProperty('error');
    expect(countAdjustment(10, 10, 'conteo')).toHaveProperty('error');
    expect(countAdjustment(10, -1, 'x')).toHaveProperty('error');
  });
});
