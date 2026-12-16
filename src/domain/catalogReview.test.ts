import { describe, expect, it } from 'vitest';
import { internalEAN13 } from './barcode';
import { catalogReview } from './catalogReview';
import type { Product } from './types';

const ok = internalEAN13(1);
const p = (id: string, extra: Partial<Product>): Product => ({
  id, barcode: internalEAN13(Number(id.replace(/\D/g, '')) + 10), name: 'P' + id, priceCents: 100, stock: 0, unit: 'und', active: true, minStock: 0, costCents: 50, category: 'Varios', ...extra,
});

describe('revisión del catálogo', () => {
  const bad = ok.slice(0, -1) + String((Number(ok.slice(-1)) + 1) % 10);
  const products = [
    p('1', {}),
    p('2', { costCents: undefined, category: ' ' }),
    p('3', { barcode: bad }),
    p('4', { barcode: 'INT-01', altBarcodes: ['12345'] }), // códigos internos: no se revisan
    p('5', { name: 'Arroz  Costeño' }),
    p('6', { name: 'arroz costeno' }),
    p('7', { name: 'Arroz Costeño', active: false, costCents: undefined }),
    p('8', { combo: [{ productId: '2', quantity: 1 }], costCents: undefined }),
  ];
  const r = catalogReview(products);
  it('marca cada aviso, solo en activos', () => {
    const byId = Object.fromEntries(r.rows.map((x) => [x.product.id, x.issues]));
    expect(byId).toEqual({
      '2': ['sin-costo', 'sin-categoria'],
      '3': ['codigo'],
      '5': ['repetido'],
      '6': ['repetido'],
      '8': ['sin-costo'],
    });
    expect(r.rows.find((x) => x.product.id === '3')!.badCodes).toEqual([bad]);
    expect(r.counts).toEqual({ 'sin-costo': 2, 'sin-categoria': 1, codigo: 1, repetido: 2 });
  });
  it('pone primero los que tienen más avisos', () => {
    expect(r.rows[0].product.id).toBe('2');
  });
});
