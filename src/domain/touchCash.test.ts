import { describe, expect, it } from 'vitest';
import { CASH_BUTTON_OPTIONS, CORNER_OPTIONS, DEFAULT_STYLE, DENSITY_OPTIONS } from './style';
import { MIN_TOUCH_PX, NARROW_MAX_WIDTH, cartCount, cashBarSummary, cashTouchSizes, touchReview } from './touchCash';

describe('botón Cobrar fijo (bloque 119)', () => {
  it('cuenta unidades y una por línea a granel', () => {
    expect(cartCount([])).toBe(0);
    expect(cartCount([{ quantity: 2 }, { quantity: 1, unit: 'und' }])).toBe(3);
    expect(cartCount([{ quantity: 0.75, unit: 'kg' }, { quantity: 3 }])).toBe(4);
    expect(cartCount([{ quantity: 0, unit: 'kg' }, { quantity: -1 }])).toBe(0);
  });

  it('resume cantidad y total, en singular o plural', () => {
    expect(cashBarSummary([], 0)).toBe('Carrito vacío');
    expect(cashBarSummary([{ quantity: 1 }], 480)).toMatch(/^1 producto · S\/\s?4\.80$/);
    expect(cashBarSummary([{ quantity: 2 }, { quantity: 1.2, unit: 'kg' }], 1250)).toMatch(/^3 productos · S\/\s?12\.50$/);
  });
});

describe('tamaños táctiles de la Caja en el celular', () => {
  it('de fábrica: 44 px los botones, 48 los + y −, 56 el Cobrar fijo', () => {
    expect(cashTouchSizes(DEFAULT_STYLE)).toEqual({ button: 44, qty: 48, payBar: 56, dialog: 44 });
  });

  it('crece con los botones de la Caja y la densidad amplia', () => {
    expect(cashTouchSizes({ ...DEFAULT_STYLE, cashButtons: 'enorme' })).toEqual({ button: 72, qty: 72, payBar: 72, dialog: 72 });
    expect(cashTouchSizes({ ...DEFAULT_STYLE, density: 'amplia' }).button).toBe(52);
  });

  it('la densidad compacta (40 px) no baja ningún control de 44 px en ninguna combinación', () => {
    expect(cashTouchSizes({ ...DEFAULT_STYLE, density: 'compacta' }).button).toBe(44);
    for (const c of CORNER_OPTIONS) {
      for (const d of DENSITY_OPTIONS) {
        for (const b of CASH_BUTTON_OPTIONS) {
          const review = touchReview({ corners: c.id, density: d.id, cashButtons: b.id, cartList: 'auto' });
          expect(review).toHaveLength(4);
          for (const r of review) {
            expect(r.ok).toBe(true);
            expect(r.px).toBeGreaterThanOrEqual(MIN_TOUCH_PX);
          }
        }
      }
    }
  });

  it('styles.css usa el mismo ancho y las mismas fórmulas', async () => {
    // Sin @types/node en el proyecto: fs se carga de forma dinámica (como en data/seedSql.test.ts).
    const nodeFs = 'node:fs';
    const fs: { readFileSync(f: URL, e: string): string } = await import(/* @vite-ignore */ nodeFs);
    const css = fs.readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
    const block = css.slice(css.indexOf(`@media (max-width: ${NARROW_MAX_WIDTH}px)`));
    expect(block.length).toBeLessThan(css.length);
    for (const rule of ['max(44px, var(--tap), var(--cash-btn-height))', 'max(48px, var(--cash-btn-height))', 'max(56px, var(--cash-btn-height))', '.cash-bar { display: flex;', '.dialog-full', '.totals-pay { display: none; }']) {
      expect(block).toContain(rule);
    }
    // Fuera del celular la barra fija no se ve.
    expect(css).toContain('.cash-bar { display: none; }');
  });
});
