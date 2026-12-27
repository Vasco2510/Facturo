/**
 * Identidad de Facturo (bloque 206): la marca del PRODUCTO, no la del negocio. Se usa solo en el login de la nube, la
 * primera configuración y la firma «Hecho con Facturo»; el resto de la app sigue los colores y el logo del negocio
 * (Vitrina › Apariencia). Colores fijos: blanco, vino, plomos y azul marino (los del tema de fábrica).
 */
export const FACTURO_BRAND = {
  name: 'Facturo',
  tagline: 'Todo tu negocio en un solo lugar',
  /** Vino: fondo del isotipo. */
  vino: '#6d1a36',
  /** Azul marino: la «F» y los títulos. */
  marino: '#16213e',
  /** Plomo: textos secundarios de la firma. */
  plomo: '#4b5563',
  plomoClaro: '#e5e7eb',
  blanco: '#ffffff',
  /** Fuente del nombre: Manrope 800, servida desde la app (@fontsource, OFL-1.1). */
  font: "'Manrope', ui-sans-serif, system-ui, sans-serif",
} as const;

/** Textos de la firma. */
export const MADE_WITH = 'Hecho con Facturo';

/**
 * Isotipo: un comprobante blanco con el borde dentado sobre un cuadrado vino, y una «F» azul marino. viewBox 64×64.
 * Formas simples para que se lea a 16 px (pestaña) y a 512 px (ícono de la app).
 */
export const FACTURO_MARK = {
  viewBox: '0 0 64 64',
  square: { rx: 14, fill: FACTURO_BRAND.vino },
  receipt: { d: 'M17 11h30v41l-5-3-5 3-5-3-5 3-5-3-5 3z', fill: FACTURO_BRAND.blanco },
  letter: { d: 'M25 19h15v5H30v5h8v5h-8v10h-5z', fill: FACTURO_BRAND.marino },
} as const;

/** El SVG del isotipo como texto (para `public/icon.svg` y pruebas). */
export function facturoMarkSvg(): string {
  const m = FACTURO_MARK;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${m.viewBox}">` +
    `<rect width="64" height="64" rx="${m.square.rx}" fill="${m.square.fill}"/>` +
    `<path d="${m.receipt.d}" fill="${m.receipt.fill}"/>` +
    `<path d="${m.letter.d}" fill="${m.letter.fill}"/>` +
    `</svg>`
  );
}
