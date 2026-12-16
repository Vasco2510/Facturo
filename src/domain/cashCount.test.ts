import { describe, expect, it } from 'vitest';
import { formatPEN } from './money';
import { cleanCount, countSummary, countTotal, DENOMINATIONS, parseCount } from './cashCount';

describe('arqueo por billetes y monedas', () => {
  it('suma el conteo en céntimos', () => {
    expect(countTotal({ '20000': 1, '1000': 3, '50': 4, '10': 7 })).toBe(20000 + 3000 + 200 + 70);
    expect(countTotal({})).toBe(0);
  });

  it('lee el formulario: vacío es cero y rechaza lo que no es entero', () => {
    expect(parseCount({ '10000': '2', '500': '', '20': ' 5 ' })).toEqual({ count: { '10000': 2, '20': 5 } });
    expect(parseCount({ '10000': '1.5' })).toEqual({ error: expect.stringMatching(/billete de/) });
    expect(parseCount({ '50': '-1' })).toEqual({ error: expect.stringMatching(/moneda de/) });
  });

  it('solo acepta denominaciones conocidas y quita los ceros', () => {
    expect(cleanCount({ '5': 1 })).toEqual({ error: 'Denominación desconocida: 5' });
    expect(cleanCount({ '100': 0, '200': 2 })).toEqual({ count: { '200': 2 } });
    expect(DENOMINATIONS.map((d) => d.cents)).toEqual([20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10]);
  });

  it('resume de mayor a menor', () => {
    expect(countSummary({ '50': 4, '10000': 2 })).toBe(`2 × ${formatPEN(10000)} · 4 × ${formatPEN(50)}`);
    expect(countSummary(undefined)).toBe('');
  });
});
