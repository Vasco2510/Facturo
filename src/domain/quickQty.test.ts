import { describe, expect, it } from 'vitest';
import { countsByUnit, lastCountedLine, MAX_QTY, QUICK_AMOUNTS, qtyLabel, stepQty } from './quickQty';
import type { CartLine } from './types';

const line = (over: Partial<CartLine> = {}): CartLine => ({
  productId: 'p1',
  barcode: '2000000000015',
  name: 'Arroz extra 1 kg',
  unitPriceCents: 480,
  quantity: 1,
  stock: 40,
  ...over,
});

describe('cantidad rápida', () => {
  it('▲ suma 1 y ▼ resta 1, sin bajar de 1 ni pasar el tope', () => {
    expect(stepQty(1, 1)).toBe(2);
    expect(stepQty(5, -1)).toBe(4);
    expect(stepQty(1, -1)).toBe(1);
    expect(stepQty(MAX_QTY, 1)).toBe(MAX_QTY);
    expect(stepQty(Number.NaN, 1)).toBe(2);
    expect(stepQty(2.6, 1)).toBe(4); // una cantidad rara se redondea
  });

  it('solo los atajos 5 y 10 (para no saturar)', () => {
    expect([...QUICK_AMOUNTS]).toEqual([5, 10]);
  });

  it('a granel no aplica', () => {
    expect(countsByUnit(line())).toBe(true);
    expect(countsByUnit(line({ unit: 'kg' }))).toBe(false);
    expect(countsByUnit(line({ bulk: { form: 'amount', amountCents: 200, text: 'S/ 2.00 de queso' } }))).toBe(false);
  });

  it('el último leído es el primero del carrito; si es a granel, no hay control', () => {
    expect(lastCountedLine([])).toBeNull();
    expect(lastCountedLine([line({ productId: 'b' }), line()])?.productId).toBe('b');
    expect(lastCountedLine([line({ unit: 'kg' }), line()])).toBeNull();
    expect(qtyLabel('Arroz', 5)).toBe('5 × Arroz');
  });
});
