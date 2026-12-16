import { describe, expect, it } from 'vitest';
import { daysBetween, daysLeftLabel, expiringLots, isValidDay } from './expiry';
import { receiptProblem, receiptReducer } from './inventory';
import type { Product, StockMovement } from './types';

const prod = (id: string, stock: number, extra: Partial<Product> = {}): Product => ({ id, barcode: id, name: id.toUpperCase(), priceCents: 100, stock, unit: 'und', active: true, minStock: 0, ...extra });
let n = 0;
const rec = (productId: string, quantity: number, createdAt: string, expiresOn?: string): StockMovement => ({
  id: 'm' + ++n, productId, type: 'purchase', quantity, stockAfter: 0, user: 'Admin', createdAt, ...(expiresOn ? { expiresOn } : {}),
});

describe('vencimientos', () => {
  it('valida fechas y cuenta días', () => {
    expect(isValidDay('2026-12-31')).toBe(true);
    expect(isValidDay('2026-02-30')).toBe(false);
    expect(isValidDay('26-12-31')).toBe(false);
    expect(daysBetween('2026-12-16', '2027-01-15')).toBe(30);
    expect(daysBetween('2026-12-16', '2026-12-10')).toBe(-6);
    expect(daysLeftLabel(-3)).toBe('venció hace 3 días');
    expect(daysLeftLabel(0)).toBe('vence hoy');
    expect(daysLeftLabel(12)).toBe('vence en 12 días');
  });

  it('reparte el stock de hoy desde la recepción más nueva (se vende primero lo más antiguo)', () => {
    // Leche: llegaron 10 (vence 20/12) y luego 10 (vence 10/01). Quedan 14: 10 de la segunda y 4 de la primera.
    const products = [prod('leche', 14), prod('pan', 0), prod('atun', 5)];
    const moves = [
      rec('leche', 10, '2026-12-01T10:00:00Z', '2026-12-20'),
      rec('leche', 10, '2026-12-10T10:00:00Z', '2027-01-10'),
      rec('pan', 5, '2026-12-10T10:00:00Z', '2026-12-12'), // sin stock: no avisa
      rec('atun', 5, '2026-12-10T10:00:00Z'), // sin fecha: no avisa
    ];
    const lots = expiringLots(products, moves, '2026-12-16', 30);
    expect(lots.map((l) => [l.name, l.expiresOn, l.remainingQty, l.status, l.daysLeft])).toEqual([
      ['LECHE', '2026-12-20', 4, 'pronto', 4],
      ['LECHE', '2027-01-10', 10, 'pronto', 25],
    ]);
    // Con 7 días de aviso solo entra la primera; pasado el 20, la primera aparece vencida.
    expect(expiringLots(products, moves, '2026-12-16', 7).map((l) => l.expiresOn)).toEqual(['2026-12-20']);
    expect(expiringLots(products, moves, '2026-12-22', 7)[0]).toMatchObject({ status: 'vencido', daysLeft: -2 });
  });

  it('si el stock no alcanza para la recepción vieja, esa ya no avisa', () => {
    const lots = expiringLots([prod('leche', 6)], [rec('leche', 10, '2026-12-01T10:00:00Z', '2026-12-18'), rec('leche', 10, '2026-12-10T10:00:00Z')], '2026-12-16');
    expect(lots).toEqual([]);
  });

  it('la hoja de recepción guarda y quita la fecha, y rechaza fechas inválidas', () => {
    let lines = receiptReducer([], { type: 'scan', product: prod('leche', 0) });
    lines = receiptReducer(lines, { type: 'setExpiry', productId: 'leche', expiresOn: '2027-01-10' });
    expect(lines[0].expiresOn).toBe('2027-01-10');
    expect(receiptProblem(lines)).toBeNull();
    expect(receiptProblem([{ ...lines[0], expiresOn: '2027-13-01' }])).toBe('Fecha de vencimiento inválida');
    lines = receiptReducer(lines, { type: 'setExpiry', productId: 'leche', expiresOn: '' });
    expect('expiresOn' in lines[0]).toBe(false);
  });
});
