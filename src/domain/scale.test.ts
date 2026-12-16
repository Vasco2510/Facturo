import { describe, expect, it } from 'vitest';
import { gs1CheckDigit } from './barcode';
import { DEFAULT_SCALE, normalizeScale, parsePrefixList, parseScaleBarcode, roundQty, scaleQuantity } from './scale';

const withCheck = (twelve: string) => twelve + gs1CheckDigit(twelve);
const on = { ...DEFAULT_SCALE, enabled: true };

describe('balanza', () => {
  it('lee peso embebido: 21 + PLU 00123 + 01250 g', () => {
    const code = withCheck('210012301250');
    expect(parseScaleBarcode(code, on)).toEqual({ plu: '00123', kind: 'weight', grams: 1250 });
    expect(scaleQuantity(parseScaleBarcode(code, on)!, 1800)).toBe(1.25);
  });
  it('lee precio embebido y deduce el peso', () => {
    const cfg = { ...on, mode: 'price' as const, pluDigits: 4 };
    const r = parseScaleBarcode(withCheck('220456002250'), cfg)!;
    expect(r).toEqual({ plu: '0456', kind: 'price', cents: 2250 });
    expect(scaleQuantity(r, 1800)).toBe(1.25);
  });
  it('ignora códigos desactivados, de otro prefijo, con verificador malo o valor 0', () => {
    const code = withCheck('210012301250');
    expect(parseScaleBarcode(code, DEFAULT_SCALE)).toBeNull();
    expect(parseScaleBarcode(withCheck('200012301250'), on)).toBeNull();
    expect(parseScaleBarcode(code.slice(0, 12) + ((Number(code[12]) + 1) % 10), on)).toBeNull();
    expect(parseScaleBarcode(withCheck('210012300000'), on)).toBeNull();
  });
  it('configuración: prefijos en rango y valores por defecto', () => {
    expect(parsePrefixList('21-23, 26')).toEqual(['21', '22', '23', '26']);
    expect(parsePrefixList('19')).toBeNull();
    expect(parsePrefixList('23-21')).toBeNull();
    expect(normalizeScale({ enabled: true, prefixes: ['2x', '24'], pluDigits: 9, mode: 'price' })).toEqual({ enabled: true, prefixes: ['24'], pluDigits: 5, mode: 'price' });
    expect(normalizeScale(undefined)).toEqual(DEFAULT_SCALE);
  });
  it('redondea a gramos', () => {
    expect(roundQty(0.1 + 0.2)).toBe(0.3);
    expect(roundQty(10 - 0.335)).toBe(9.665);
  });
});
