import { describe, expect, it } from 'vitest';
import { BOM } from './csv';
import { abcAnalysis, abcToCsv } from './abc';
import type { ProductRow } from './reports';

const row = (productId: string, netCents: number, marginCents: number | null = null): ProductRow => ({
  productId, name: productId, category: 'X', quantity: 1, netCents, costCents: null, marginCents, marginPct: null, usesCurrentCost: false,
});

describe('productos más importantes (ABC, bloque 67)', () => {
  it('corta en 80 % y 95 % por lo acumulado antes de cada producto', () => {
    // Total 1000: a 500 (0→50), b 250 (50→75), c 100 (75→85), d 60 (85→91), e 40 (91→95), f 50 (95→100... orden por neto)
    const { rows, summary } = abcAnalysis([row('e', 40), row('a', 500, 100), row('c', 100), row('b', 250, 50), row('d', 60), row('f', 50)]);
    expect(rows.map((r) => `${r.productId}${r.cls}`)).toEqual(['aA', 'bA', 'cA', 'dB', 'fB', 'eC']);
    expect(rows[0]).toMatchObject({ sharePct: 50, cumulativePct: 50 });
    expect(rows.at(-1)?.cumulativePct).toBe(100);
    expect(summary[0]).toMatchObject({ cls: 'A', count: 3, netCents: 850, netPct: 85, marginCents: 150, withoutCost: 1, productsPct: 50 });
    expect(summary[2]).toMatchObject({ cls: 'C', count: 1, netCents: 40 });
  });

  it('un solo producto es A; lo todo devuelto es C; sin ventas no divide por cero', () => {
    expect(abcAnalysis([row('x', 900)]).rows[0].cls).toBe('A');
    const r = abcAnalysis([row('x', 900), row('y', -50)]);
    expect(r.rows.map((x) => x.cls)).toEqual(['A', 'C']);
    expect(abcAnalysis([]).summary.every((s) => s.count === 0 && s.netPct === 0)).toBe(true);
    const csv = abcToCsv(r.rows).replace(BOM, '').trim().split('\r\n');
    expect(csv[0]).toBe('clase;producto;categoria;monto_neto;porcentaje;acumulado;margen');
    expect(csv[1]).toBe('A;x;X;9.00;100.0;100.0;');
  });
});
