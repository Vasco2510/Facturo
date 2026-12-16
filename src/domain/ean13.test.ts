import { describe, expect, it } from 'vitest';
import { ean13Modules, ean13Svg, toEAN13 } from './ean13';

// Tablas publicadas del estándar (escritas aquí a mano, independientes del código que las deriva).
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** Decodificador de prueba: lee las barras de vuelta a dígitos con las tablas publicadas. */
function decode(m: string): string {
  expect(m).toHaveLength(95);
  expect(m.slice(0, 3)).toBe('101');
  expect(m.slice(45, 50)).toBe('01010');
  expect(m.slice(92)).toBe('101');
  let parity = '';
  let left = '';
  for (let i = 0; i < 6; i++) {
    const chunk = m.slice(3 + i * 7, 10 + i * 7);
    const l = L.indexOf(chunk);
    const g = G.indexOf(chunk);
    expect(l >= 0 || g >= 0).toBe(true);
    parity += l >= 0 ? 'L' : 'G';
    left += l >= 0 ? l : g;
  }
  let right = '';
  for (let i = 0; i < 6; i++) right += R.indexOf(m.slice(50 + i * 7, 57 + i * 7));
  return String(PARITY.indexOf(parity)) + left + right;
}

describe('EAN-13', () => {
  it.each(['4006381333931', '5901234123457', '7750182002363', '2000000000015', '0012345678905'])('codifica %s y se lee de vuelta', (code) => {
    expect(decode(ean13Modules(code))).toBe(code);
  });

  it('acepta UPC-A y rechaza códigos que no se pueden dibujar', () => {
    expect(toEAN13('012345678905')).toBe('0012345678905');
    expect(toEAN13('4006381333931')).toBe('4006381333931');
    expect(toEAN13('4006381333932')).toBeNull(); // dígito verificador malo
    expect(toEAN13('ABC-123')).toBeNull();
  });

  it('el SVG tiene una barra por cada tramo negro y el texto legible', () => {
    const m = ean13Modules('4006381333931');
    const runs = m.match(/1+/g)!.length;
    const svg = ean13Svg('4006381333931');
    expect(svg.match(/<rect x=/g)).toHaveLength(runs);
    expect(svg).toContain('>006381<');
    expect(svg).toContain('>333931<');
    expect(svg).toContain('width="38.61mm"');
  });
});
