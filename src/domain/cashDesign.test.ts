import { describe, expect, it } from 'vitest';
import { THEME_PRESETS, contrastRatio, readableOn, type Theme } from './theme';
import { themeSurfaceVars } from './surface';

/**
 * Bloque 180: las combinaciones texto/fondo que usa el diseño de Login, cabecera y Caja (ver el final de styles.css)
 * cumplen 4.5:1 en cada tema listo, claro y oscuro.
 */
// Sin @types/node: fs se carga de forma dinámica (solo corre en Node).
const nodeFs = 'node:fs';
const all: { name: string; t: Theme }[] = THEME_PRESETS.flatMap((p) => [
  { name: `${p.id} claro`, t: p.light },
  { name: `${p.id} oscuro`, t: p.dark },
]);

describe('contraste del diseño de Login, cabecera y Caja (bloque 180)', () => {
  it('texto sobre las superficies del login, el carrito, el total y el cobro (surface-1/2/3 y fondo)', () => {
    for (const { name, t } of all) {
      const v = themeSurfaceVars(t);
      for (const k of ['--surface-1', '--surface-2', '--surface-3']) {
        expect(contrastRatio(t.text, v[k]), `${name} texto sobre ${k}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(t.text, t.background), `${name} texto sobre fondo`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('botón de cobrar y método de pago elegido (texto legible sobre su color)', () => {
    for (const { name, t } of all) {
      expect(contrastRatio(readableOn(t.button), t.button), `${name} botón`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(readableOn(t.accent), t.accent), `${name} elegido`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('módulo elegido en la cabecera y texto de la cabecera de vidrio', () => {
    for (const { name, t } of all) {
      const v = themeSurfaceVars(t);
      expect(contrastRatio(readableOn(t.accent), t.accent), `${name} módulo`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(v['--on-glass'], t.header), `${name} cabecera`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('el CSS del bloque 180 no tiene colores fijos, ni difuminado ni sombras pesadas en la Caja', async () => {
    const fs: { readFileSync(f: string, e: string): string } = await import(/* @vite-ignore */ nodeFs);
    const css = fs.readFileSync('src/styles.css', 'utf8');
    const mine = css.slice(css.indexOf('Diseño de Login, cabecera y Caja (bloque 180)'));
    expect(mine.length).toBeGreaterThan(500);
    expect(mine).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(mine).not.toMatch(/rgba?\(/);
    expect(mine).not.toMatch(/backdrop-filter/);
    expect(mine).not.toMatch(/\.(totals|cash-bar|checkout|dialog-full)[^{]*\{[^}]*var\(--shadow-[23]\)/);
  });

  it('bloque 181: texto sobre las superficies de tablas y tarjetas, y error sobre surface-2 en Vitrina, Cuentas y Equipo', () => {
    for (const { name, t } of all) {
      const v = themeSurfaceVars(t);
      for (const k of ['--surface-1', '--surface-2', '--surface-3']) {
        expect(contrastRatio(t.text, v[k]), `${name} texto sobre ${k}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(t.error, v['--surface-2']), `${name} error sobre surface-2`).toBeGreaterThanOrEqual(3);
    }
  });

  it('el CSS del bloque 181 no tiene colores fijos, ni difuminado ni sombras pesadas', async () => {
    const fs: { readFileSync(f: string, e: string): string } = await import(/* @vite-ignore */ nodeFs);
    const css = fs.readFileSync('src/styles.css', 'utf8');
    const mine = css.slice(css.indexOf('Diseño de Vitrina, Cuentas y Equipo (bloque 181)'));
    expect(mine.length).toBeGreaterThan(500);
    expect(mine).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(mine).not.toMatch(/rgba?\(/);
    expect(mine).not.toMatch(/backdrop-filter/);
    expect(mine).not.toMatch(/var\(--shadow-[23]\)/);
  });
});
