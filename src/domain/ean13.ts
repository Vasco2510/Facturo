import { isValidGS1 } from './barcode';

/** Codificador EAN-13 propio (sin paquetes): 95 módulos de barra, más el texto legible. */
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const R = L.map((p) => [...p].map((b) => (b === '1' ? '0' : '1')).join(''));
const G = R.map((p) => [...p].reverse().join(''));
// Paridad de los 6 dígitos de la izquierda según el primer dígito.
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** Acepta EAN-13 y UPC-A (12 dígitos, se le antepone 0). Devuelve el EAN-13 o null si no se puede dibujar. */
export function toEAN13(code: string): string | null {
  const c = code.trim();
  const ean = /^\d{12}$/.test(c) ? '0' + c : c;
  return /^\d{13}$/.test(ean) && isValidGS1(ean) ? ean : null;
}

/** Cadena de 95 "0"/"1": guarda 101, 6 dígitos, guarda central 01010, 6 dígitos, guarda 101. */
export function ean13Modules(ean: string): string {
  if (!/^\d{13}$/.test(ean)) throw new Error('EAN-13 inválido');
  const d = [...ean].map(Number);
  const parity = PARITY[d[0]];
  let out = '101';
  for (let i = 1; i <= 6; i++) out += (parity[i - 1] === 'L' ? L : G)[d[i]];
  out += '01010';
  for (let i = 7; i <= 12; i++) out += R[d[i]];
  return out + '101';
}

/**
 * SVG del código: barras en negro, guardas más largas y los dígitos debajo.
 * Medidas en módulos; con ancho 0.33 mm por módulo queda del tamaño estándar (≈ 37 mm).
 */
export function ean13Svg(ean: string, opts: { moduleMm?: number } = {}): string {
  const m = ean13Modules(ean);
  const quiet = 11; // zona en blanco a cada lado
  const w = 95 + quiet * 2;
  const barH = 60;
  const guardH = 66;
  const h = 76;
  const guards = new Set([0, 1, 2, 45, 46, 47, 48, 49, 92, 93, 94]);
  const rects: string[] = [];
  for (let i = 0; i < 95; ) {
    if (m[i] !== '1') {
      i++;
      continue;
    }
    let j = i;
    while (j < 95 && m[j] === '1') j++;
    const long = guards.has(i);
    rects.push(`<rect x="${quiet + i}" y="0" width="${j - i}" height="${long ? guardH : barH}"/>`);
    i = j;
  }
  const t = (x: number, s: string) => `<text x="${x}" y="${h - 1}" text-anchor="middle">${s}</text>`;
  const texts = [t(quiet - 5, ean[0]), t(quiet + 3 + 21, ean.slice(1, 7)), t(quiet + 50 + 21, ean.slice(7))];
  const mm = opts.moduleMm ?? 0.33;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${(w * mm).toFixed(2)}mm" height="${(h * mm).toFixed(2)}mm" role="img" aria-label="Código de barras ${ean}">` +
    `<rect width="${w}" height="${h}" fill="#fff"/><g fill="#000">${rects.join('')}</g>` +
    `<g font-family="monospace" font-size="10" fill="#000">${texts.join('')}</g></svg>`
  );
}
