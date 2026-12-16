import { describe, expect, it } from 'vitest';
import { buildPayments, paymentsCover } from './payment';

describe('pagos mixtos', () => {
  it('un solo medio sin monto cubre el total', () => {
    expect(buildPayments([{ method: 'yape', amountCents: null, reference: ' 123 ' }], 1500)).toEqual([{ method: 'yape', amountCents: 1500, reference: '123' }]);
  });
  it('efectivo fijo + resto por Yape; vuelto solo del efectivo', () => {
    const p = buildPayments([{ method: 'efectivo', amountCents: 2000, receivedCents: 5000 }, { method: 'yape', amountCents: null }], 3550);
    expect(p).toEqual([
      { method: 'efectivo', amountCents: 2000, receivedCents: 5000, changeCents: 3000 },
      { method: 'yape', amountCents: 1550 },
    ]);
    expect(paymentsCover(p, 3550)).toBe(true);
  });
  it('suma exacta con todos los montos', () => {
    expect(buildPayments([{ method: 'tarjeta', amountCents: 1000 }, { method: 'plin', amountCents: 500 }], 1500)).toHaveLength(2);
  });
  it('errores: falta, sobra, dos efectivos, dos abiertos, efectivo insuficiente', () => {
    expect(() => buildPayments([{ method: 'tarjeta', amountCents: 1000 }], 1500)).toThrow('Falta cobrar S/ 5.00');
    expect(() => buildPayments([{ method: 'tarjeta', amountCents: 2000 }], 1500)).toThrow('superan el total por S/ 5.00');
    expect(() => buildPayments([{ method: 'tarjeta', amountCents: 1500 }, { method: 'yape', amountCents: null }], 1500)).toThrow('Sobra una línea');
    expect(() => buildPayments([{ method: 'efectivo', amountCents: 500 }, { method: 'efectivo', amountCents: null }], 1500)).toThrow('una sola línea de efectivo');
    expect(() => buildPayments([{ method: 'yape', amountCents: null }, { method: 'plin', amountCents: null }], 1500)).toThrow('salvo uno');
    expect(() => buildPayments([{ method: 'efectivo', amountCents: 1000, receivedCents: 500 }, { method: 'yape', amountCents: null }], 1500)).toThrow('menor a su monto');
    expect(() => buildPayments([], 1500)).toThrow();
  });
});
