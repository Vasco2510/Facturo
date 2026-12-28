import { describe, expect, it } from 'vitest';
import { expirySummary, retireExpiredInput } from './expiry';
import { productLots, stockLots } from './stockLots';
import type { Product, StockMovement } from './types';

const prod = (id: string, stock: number, extra: Partial<Product> = {}): Product => ({ id, barcode: id, name: id.toUpperCase(), priceCents: 300, stock, unit: 'und', active: true, minStock: 0, ...extra });
let n = 0;
const mv = (productId: string, type: StockMovement['type'], quantity: number, createdAt: string, extra: Partial<StockMovement> = {}): StockMovement => ({
  id: 'm' + ++n, productId, type, quantity, stockAfter: 0, user: 'Admin', createdAt, ...extra,
});
const left = (lots: ReturnType<typeof productLots>) => lots.map((l) => [l.source, l.expiresOn ?? '-', l.remainingQty]);

describe('lotes de stock (FEFO)', () => {
  it('la venta descuenta del lote que vence primero, aunque haya llegado después', () => {
    const moves = [
      mv('yog', 'purchase', 10, '2026-12-01T10:00:00Z', { expiresOn: '2027-01-20' }),
      mv('yog', 'purchase', 10, '2026-12-05T10:00:00Z', { expiresOn: '2026-12-25' }),
      mv('yog', 'sale', -12, '2026-12-06T10:00:00Z', { saleId: 's1' }),
    ];
    expect(left(productLots(prod('yog', 8), moves))).toEqual([['recepcion', '2027-01-20', 8]]);
  });

  it('migración: el stock que había antes de las recepciones es el lote «anterior» y sale primero', () => {
    // Había 5 sin fecha (stockAfter − cantidad del primer movimiento), llegaron 10 que vencen; se vendieron 7.
    const moves = [
      mv('leche', 'purchase', 10, '2026-12-01T10:00:00Z', { expiresOn: '2026-12-20', stockAfter: 15 }),
      mv('leche', 'sale', -7, '2026-12-02T10:00:00Z', { saleId: 's1', stockAfter: 8 }),
    ];
    expect(left(productLots(prod('leche', 8), moves))).toEqual([['recepcion', '2026-12-20', 8]]);
    // Sin ningún movimiento, todo el stock es un solo lote «anterior».
    expect(left(productLots(prod('arroz', 12), []))).toEqual([['anterior', '-', 12]]);
  });

  it('la anulación de una venta vuelve al lote del que salió', () => {
    const moves = [
      mv('pan', 'purchase', 6, '2026-12-01T10:00:00Z', { expiresOn: '2026-12-10' }),
      mv('pan', 'purchase', 6, '2026-12-02T10:00:00Z', { expiresOn: '2026-12-12' }),
      mv('pan', 'sale', -8, '2026-12-03T10:00:00Z', { saleId: 's1' }), // 6 del 10/12 y 2 del 12/12
      mv('pan', 'void', 8, '2026-12-03T11:00:00Z', { saleId: 's1' }),
    ];
    expect(left(productLots(prod('pan', 12), moves))).toEqual([['recepcion', '2026-12-10', 6], ['recepcion', '2026-12-12', 6]]);
    // Una devolución parcial vuelve primero al lote de fecha más lejana.
    const partial = [...moves.slice(0, 3), mv('pan', 'return', 1, '2026-12-03T11:00:00Z', { saleId: 's1' })];
    expect(left(productLots(prod('pan', 5), partial))).toEqual([['recepcion', '2026-12-12', 5]]);
  });

  it('la merma «vencido» saca de los lotes con fecha; el conteo al alza abre un lote «ajuste»', () => {
    const moves = [
      mv('queso', 'purchase', 4, '2026-12-01T10:00:00Z', { expiresOn: '2026-12-05', stockAfter: 7 }), // había 3 sin fecha
      mv('queso', 'adjustment', -4, '2026-12-06T10:00:00Z', { waste: { reason: 'vencido' } }),
      mv('queso', 'adjustment', 2, '2026-12-07T10:00:00Z'),
    ];
    expect(left(productLots(prod('queso', 5), moves))).toEqual([['anterior', '-', 3], ['ajuste', '-', 2]]);
    // Un conteo a la baja descuenta como una venta (FEFO: primero «anterior»).
    const down = [moves[0], mv('queso', 'adjustment', -5, '2026-12-02T10:00:00Z')];
    expect(left(productLots(prod('queso', 2), down))).toEqual([['recepcion', '2026-12-05', 2]]);
  });

  it('cuadra con el stock real cuando hubo cambios sin movimiento', () => {
    const moves = [mv('atun', 'purchase', 10, '2026-12-01T10:00:00Z', { expiresOn: '2027-06-01' })];
    expect(left(productLots(prod('atun', 13), moves))).toEqual([['anterior', '-', 3], ['recepcion', '2027-06-01', 10]]);
    expect(left(productLots(prod('atun', 4), moves))).toEqual([['recepcion', '2027-06-01', 4]]);
    expect(productLots(prod('atun', -2), moves)).toEqual([]);
    // Los productos inactivos no aparecen.
    expect(stockLots([prod('atun', 4, { active: false })], moves)).toEqual([]);
  });
});

describe('resumen de vencimientos', () => {
  it('agrupa en vencidos / 7 / 15 / 30 días con el valor en riesgo a costo', () => {
    const products = [prod('a', 10, { costCents: 200 }), prod('b', 5), prod('c', 3, { costCents: 100 })];
    const moves = [
      mv('a', 'purchase', 4, '2026-12-01T10:00:00Z', { expiresOn: '2026-12-14', stockAfter: 4 }), // vencido
      mv('a', 'purchase', 6, '2026-12-02T10:00:00Z', { expiresOn: '2026-12-20', stockAfter: 10 }), // 5 días
      mv('b', 'purchase', 5, '2026-12-02T10:00:00Z', { expiresOn: '2026-12-28', stockAfter: 5 }), // 13 días, sin costo
      mv('c', 'purchase', 3, '2026-12-02T10:00:00Z', { expiresOn: '2027-01-10', stockAfter: 3 }), // 26 días
    ];
    const s = expirySummary(products, moves, '2026-12-15');
    expect(s.buckets.map((b) => [b.id, b.lots.length, b.units, b.valueCents, b.noCost])).toEqual([
      ['vencido', 1, 4, 800, 0],
      ['d7', 1, 6, 1200, 0],
      ['d15', 1, 5, 0, 1],
      ['d30', 1, 3, 300, 0],
    ]);
    expect([s.atRiskCents, s.expiredCount, s.soonCount]).toEqual([2300, 1, 3]);
    const expired = s.buckets[0].lots[0];
    expect(retireExpiredInput(expired, 'Rosa')).toEqual({ productId: 'a', quantity: 4, reason: 'vencido', note: 'Retirado: venció el 2026-12-14', user: 'Rosa' });
  });
});
