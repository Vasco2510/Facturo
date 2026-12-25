import { describe, expect, it } from 'vitest';
import { DEFAULT_DARK_THEME, DEFAULT_THEME, deriveTheme, MIN_CONTRAST, THEME_PRESETS, activeTheme, contrastRatio, isDarkTheme, mix, normalizeColorMode, normalizeHex, normalizeTheme, presetOf, readableOn, resolveColorMode, themeToCssVars, themeWarnings } from './theme';

describe('colores de la marca', () => {
  it('normaliza hex', () => {
    expect(normalizeHex('#ABC')).toBe('#aabbcc');
    expect(normalizeHex(' #0F766E ')).toBe('#0f766e');
    expect(normalizeHex('red')).toBeNull();
    expect(normalizeHex(12)).toBeNull();
  });
  it('rellena el tema con valores por defecto', () => {
    expect(normalizeTheme(undefined)).toEqual(DEFAULT_THEME);
    // Otro color base = un tema propio: los extras que falten se calculan desde la base (como los datos de antes del 142).
    expect(normalizeTheme({ primary: '#f00', text: 'nope' })).toEqual(deriveTheme({ ...DEFAULT_THEME, primary: '#ff0000' }));
  });
  it('calcula contraste WCAG', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 1);
  });
  it('elige el texto legible sobre un color', () => {
    expect(readableOn('#0f766e')).toBe('#ffffff');
    expect(readableOn('#fde047')).toBe('#0f172a');
  });
  it('avisa cuando el texto no se lee', () => {
    expect(themeWarnings(DEFAULT_THEME)).toEqual([]);
    expect(themeWarnings({ ...DEFAULT_THEME, text: '#dddddd' }).length).toBeGreaterThan(0);
  });
  it('mezcla y genera variables CSS', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    const v = themeToCssVars(DEFAULT_THEME);
    expect(v['--accent']).toBe(DEFAULT_THEME.primary);
    expect(v['--on-accent']).toBe('#ffffff');
    expect(Object.values(v).every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true);
  });
});

describe('temas listos y modo oscuro (bloque 141)', () => {
  it('hay siete temas con ids únicos y colores válidos (bloque 224: + Vino y azul marino)', () => {
    expect(THEME_PRESETS).toHaveLength(7);
    expect(new Set(THEME_PRESETS.map((p) => p.id)).size).toBe(7);
    for (const p of THEME_PRESETS) {
      expect(normalizeTheme(p.light)).toEqual(p.light);
      expect(normalizeTheme(p.dark)).toEqual(p.dark);
    }
    expect(THEME_PRESETS[0].light).toEqual(DEFAULT_THEME);
    expect(THEME_PRESETS[0].dark).toEqual(DEFAULT_DARK_THEME);
  });

  for (const p of THEME_PRESETS) {
    for (const [mode, t] of [['claro', p.light], ['oscuro', p.dark]] as const) {
      it(`${p.label} (${mode}) pasa WCAG AA`, () => {
        expect(themeWarnings(t)).toEqual([]);
        const v = themeToCssVars(t);
        expect(contrastRatio(t.text, t.background)).toBeGreaterThanOrEqual(MIN_CONTRAST);
        expect(contrastRatio(t.text, t.surface)).toBeGreaterThanOrEqual(MIN_CONTRAST);
        expect(contrastRatio(v['--on-accent'], t.primary)).toBeGreaterThanOrEqual(MIN_CONTRAST);
        expect(contrastRatio(t.accent, t.surface)).toBeGreaterThanOrEqual(MIN_CONTRAST);
        expect(contrastRatio(v['--err'], t.surface)).toBeGreaterThanOrEqual(MIN_CONTRAST);
        expect(contrastRatio(t.text, v['--warn'])).toBeGreaterThanOrEqual(MIN_CONTRAST);
        expect(contrastRatio(v['--ok'], v['--ok-bg'])).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(v['--muted'], t.surface)).toBeGreaterThanOrEqual(3);
        expect(isDarkTheme(t)).toBe(mode === 'oscuro');
      });
    }
  }

  it('modo automático sigue al celular', () => {
    expect(resolveColorMode('auto', true)).toBe('oscuro');
    expect(resolveColorMode('auto', false)).toBe('claro');
    expect(resolveColorMode('claro', true)).toBe('claro');
    expect(resolveColorMode('oscuro', false)).toBe('oscuro');
    const c = { theme: DEFAULT_THEME, themeDark: DEFAULT_DARK_THEME };
    expect(activeTheme({ ...c, colorMode: 'auto' }, true)).toEqual(DEFAULT_DARK_THEME);
    expect(activeTheme({ ...c, colorMode: 'auto' }, false)).toEqual(DEFAULT_THEME);
    expect(activeTheme({ ...c, colorMode: 'claro' }, true)).toEqual(DEFAULT_THEME);
    expect(activeTheme({ ...c, colorMode: 'oscuro' }, false)).toEqual(DEFAULT_DARK_THEME);
  });

  it('normaliza el modo y reconoce el tema elegido', () => {
    expect(normalizeColorMode('auto')).toBe('auto');
    expect(normalizeColorMode('oscuro')).toBe('oscuro');
    expect(normalizeColorMode('noche')).toBe('claro');
    expect(normalizeColorMode(undefined)).toBe('claro');
    const uva = THEME_PRESETS.find((p) => p.id === 'uva')!;
    expect(presetOf({ ...uva.light }, { ...uva.dark })?.id).toBe('uva');
    expect(presetOf({ ...uva.light, primary: '#000000' }, uva.dark)).toBeNull();
    expect(normalizeTheme({ primary: '#123' }, DEFAULT_DARK_THEME)).toEqual(deriveTheme({ ...DEFAULT_DARK_THEME, primary: '#112233' }));
    expect(normalizeTheme({}, DEFAULT_DARK_THEME)).toEqual(DEFAULT_DARK_THEME); // sin nada: el oscuro de fábrica tal cual
  });

  it('en un tema oscuro los errores se aclaran para leerse', () => {
    expect(themeToCssVars(DEFAULT_THEME)['--err']).toBe('#b42318');
    expect(themeToCssVars(DEFAULT_DARK_THEME)['--err']).toBe('#ff8a80');
  });
});

describe('más colores (bloque 142)', () => {
  it('los colores nuevos existen en los dos juegos de cada tema y pasan WCAG AA', () => {
    for (const p of THEME_PRESETS) {
      for (const t of [p.light, p.dark]) {
        for (const k of ['header', 'button', 'warning', 'error'] as const) expect(normalizeHex(t[k])).toBe(t[k]);
        const v = themeToCssVars(t);
        expect(contrastRatio(v['--on-btn'], t.button)).toBeGreaterThanOrEqual(MIN_CONTRAST);
        expect(contrastRatio(v['--on-header'], t.header)).toBeGreaterThanOrEqual(MIN_CONTRAST);
        expect(contrastRatio(v['--warn-strong'], t.surface)).toBeGreaterThanOrEqual(MIN_CONTRAST);
        expect(contrastRatio(v['--on-err'], t.error)).toBeGreaterThanOrEqual(MIN_CONTRAST);
      }
    }
  });

  it('cada color va a su variable CSS', () => {
    const t = { ...DEFAULT_THEME, header: '#1e3a8a', button: '#facc15', warning: '#92400e', error: '#991b1b' };
    const v = themeToCssVars(t);
    expect(v['--header']).toBe('#1e3a8a');
    expect(v['--on-header']).toBe('#ffffff');
    expect(v['--btn']).toBe('#facc15');
    expect(v['--on-btn']).toBe('#0f172a');
    expect(v['--warn-strong']).toBe('#92400e');
    expect(v['--warn']).toBe(mix('#92400e', t.surface, 0.82));
    expect(v['--err']).toBe('#991b1b');
    expect(v['--on-err']).toBe('#ffffff');
    expect(v['--accent']).toBe(t.primary); // la pestaña activa sigue con el color principal
  });

  it('el texto sobre cualquier color se elige solo para que se lea (al menos 4.5:1)', () => {
    // Recorre una grilla de colores, incluidos los tonos medios más difíciles.
    for (let r = 0; r <= 255; r += 17) {
      for (let g = 0; g <= 255; g += 17) {
        for (let b = 0; b <= 255; b += 51) {
          const c = '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('');
          expect(contrastRatio(readableOn(c), c), c).toBeGreaterThanOrEqual(MIN_CONTRAST);
        }
      }
    }
    expect(readableOn('#ffffff')).toBe('#0f172a');
    expect(readableOn('#000000')).toBe('#ffffff');
  });

  it('avisa si el color de alerta, de error o la cabecera no se leen', () => {
    expect(themeWarnings({ ...DEFAULT_THEME, warning: '#fde68a' }).join(' ')).toMatch(/alerta/);
    expect(themeWarnings({ ...DEFAULT_THEME, error: '#fecaca' }).join(' ')).toMatch(/error/);
  });

  it('los datos guardados sin los colores nuevos se ven igual que antes', () => {
    const viejo = normalizeTheme({ primary: '#6d28d9', accent: '#047857', background: '#faf5ff', surface: '#ffffff', text: '#1e1b4b' });
    expect(viejo.button).toBe('#6d28d9');
    expect(viejo.error).toBe('#b91c1c');
    expect(presetOf(viejo, normalizeTheme({ primary: '#a78bfa', accent: '#34d399', background: '#13111c', surface: '#1f1b2e', text: '#ede9fe' }, DEFAULT_DARK_THEME))?.id).toBe('uva');
    expect(normalizeTheme({ primary: '#123' }, DEFAULT_DARK_THEME).error).toBe('#fca5a5');
  });
});

import { mutedText as mutedOf } from './theme';
describe('texto secundario legible (bloque 244)', () => {
  it('--muted llega a 4.5:1 contra tarjeta y fondo en todos los temas, claros y oscuros', () => {
    for (const p of THEME_PRESETS) {
      for (const t of [p.light, p.dark]) {
        const c = mutedOf(t);
        expect(contrastRatio(c, t.surface), `${p.id}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(c, t.background), `${p.id}`).toBeGreaterThanOrEqual(4.5);
        // sigue siendo secundario: menos contraste que el texto normal
        expect(contrastRatio(c, t.surface)).toBeLessThanOrEqual(contrastRatio(t.text, t.surface));
      }
    }
  });
});
