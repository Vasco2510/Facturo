import { describe, expect, it } from 'vitest';
import { pairsToCsv, productPairs } from './pairs';
import type { Sale, SaleLine } from './types';

const l = (id: string, name: string, q = 1): SaleLine => ({ productId: id, barcode: id, name, unitPriceCents: 100, quantity: q, lineTotalCents: 100 * q });
let n = 0;
const s = (day: string, lines: SaleLine[], extra: Partial<Sale> = {}): Sale => ({
  id: 's' + ++n, number: n, createdAt: `${day}T15:00:00Z`, cashier: 'Caja', customer: null, lines, subtotalCents: 0, taxCents: 0, totalCents: 100, payments: [], status: 'completed', ...extra,
});
const day = (iso: string) => iso.slice(0, 10);

describe('productos que se venden juntos', () => {
  const sales = [
    s('2026-12-10', [l('pan', 'Pan'), l('lec', 'Leche'), l('pan', 'Pan', 3)]),
    s('2026-12-11', [l('lec', 'Leche'), l('pan', 'Pan'), l('caf', 'Café')]),
    s('2026-12-11', [l('caf', 'Café'), l('pan', 'Pan')]),
    s('2026-12-12', [l('pan', 'Pan')]),
    s('2026-12-12', [l('pan', 'Pan'), l('lec', 'Leche')], { status: 'voided' }),
    s('2026-12-12', [l('cmb', 'Combo desayuno'), l('lec', 'Leche')]),
    s('2026-12-20', [l('pan', 'Pan'), l('lec', 'Leche')]),
  ];
  it('cuenta pares por ticket, sin anuladas ni repetidos, y ordena por veces', () => {
    const r = productPairs(sales, '2026-12-10', '2026-12-12', {}, day);
    expect(r.tickets).toBe(5);
    expect(r.multiTickets).toBe(4);
    expect(r.rows.map((x) => [x.a.name, x.b.name, x.count, x.pct])).toEqual([
      ['Café', 'Pan', 2, 50],
      ['Leche', 'Pan', 2, 50],
    ]);
  });
  it('con mínimo 1 muestra todos y respeta el límite', () => {
    const r = productPairs(sales, '2026-12-10', '2026-12-12', { minCount: 1, limit: 3 }, day);
    expect(r.rows.map((x) => `${x.a.name}+${x.b.name}`)).toEqual(['Café+Pan', 'Leche+Pan', 'Café+Leche']);
  });
  it('exporta a CSV', () => {
    const csv = pairsToCsv(productPairs(sales, '2026-12-10', '2026-12-12', {}, day));
    expect(csv.replace(/^﻿/, '').split('\r\n').slice(0, 3)).toEqual(['producto_a;producto_b;tickets_juntos;pct_tickets', 'Café;Pan;2;50', 'Leche;Pan;2;50']);
  });
});
