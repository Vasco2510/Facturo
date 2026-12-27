import { describe, expect, it } from 'vitest';
import {
  APPEARANCE_SECTIONS,
  appearanceChanges,
  appearanceOf,
  discardAppearance,
  restoredAppearance,
  sameAppearance,
  sampleSale,
  withAppearance,
} from './appearance';
import { DEFAULT_SETTINGS, settingsProblem, type Settings } from './settings';
import { DEFAULT_DARK_THEME, DEFAULT_THEME, THEME_PRESETS, activeTheme, presetOf } from './theme';
import { DEFAULT_TYPOGRAPHY } from './typography';
import { DEFAULT_STYLE, type Style } from './style';
import { ticketModel } from './ticket';
import { DEFAULT_TEXTS } from './texts';

const saved: Settings = {
  ...DEFAULT_SETTINGS,
  businessName: 'Bodega Rosita',
  ruc: '20123456786',
  logo: 'data:image/png;base64,AAAA',
  theme: { ...DEFAULT_THEME, primary: '#1d4ed8' },
  typography: { ...DEFAULT_TYPOGRAPHY, font: 'serif', size: 'large' },
  ticketFooter: 'Vuelva pronto',
  dailyGoalCents: 150000,
};

describe('Apariencia (bloque 140)', () => {
  it('tiene las seis secciones en orden', () => {
    expect(APPEARANCE_SECTIONS.map((s) => s.label)).toEqual(['Marca', 'Colores', 'Letras', 'Estilo', 'Textos', 'Ícono']);
  });

  it('separa la apariencia y la vuelve a poner sin tocar el resto de la configuración', () => {
    const a = appearanceOf(saved);
    expect(a).toEqual({ businessName: 'Bodega Rosita', logo: saved.logo, theme: saved.theme, themeDark: DEFAULT_DARK_THEME, colorMode: 'claro', typography: saved.typography, style: DEFAULT_STYLE, ticketFooter: 'Vuelva pronto', texts: DEFAULT_TEXTS });
    const next = withAppearance(saved, { ...a, theme: { ...a.theme, text: '#000000' } });
    expect(next.ruc).toBe('20123456786');
    expect(next.dailyGoalCents).toBe(150000);
    expect(next.theme.text).toBe('#000000');
    expect(saved.theme.text).toBe(DEFAULT_THEME.text); // no muta lo guardado
  });

  it('dice qué cambió respecto de lo guardado', () => {
    const a = appearanceOf(saved);
    expect(appearanceChanges(a, a)).toEqual([]);
    expect(sameAppearance(a, appearanceOf(saved))).toBe(true);
    const draft = { ...a, logo: null, theme: { ...a.theme, accent: '#000000' }, typography: { ...a.typography, size: 'small' as const }, ticketFooter: 'Gracias' };
    expect(appearanceChanges(a, draft)).toEqual(['logo', 'colores', 'letras', 'textos']);
    expect(appearanceChanges(a, { ...a, businessName: 'Otra' })).toEqual(['nombre']);
    // Bloque 143: cada parte de las letras cuenta como cambio.
    for (const patch of [{ headingFont: 'mono' }, { headingWeight: 'black' }, { totalSize: 'enorme' }] as const) {
      expect(appearanceChanges(a, { ...a, typography: { ...a.typography, ...patch } })).toEqual(['letras']);
    }
  });

  it('«Descartar cambios» vuelve exactamente a lo guardado', () => {
    const a = appearanceOf(saved);
    const draft = { ...a, logo: null, theme: { ...DEFAULT_THEME, primary: '#ff0000' }, businessName: 'X' };
    expect(appearanceChanges(a, draft).length).toBeGreaterThan(0);
    const back = discardAppearance(saved);
    expect(back).toEqual(a);
    expect(appearanceChanges(a, back)).toEqual([]);
  });

  it('«Restaurar todo» pone la apariencia de fábrica, conserva el nombre y solo es borrador', () => {
    const r = restoredAppearance(appearanceOf(saved));
    expect(r).toEqual({ businessName: 'Bodega Rosita', logo: null, theme: DEFAULT_THEME, themeDark: DEFAULT_DARK_THEME, colorMode: 'claro', typography: DEFAULT_TYPOGRAPHY, style: DEFAULT_STYLE, ticketFooter: DEFAULT_SETTINGS.ticketFooter, texts: DEFAULT_TEXTS });
    expect(appearanceChanges(appearanceOf(saved), r)).toEqual(['logo', 'colores', 'letras', 'textos']);
    expect(appearanceChanges(appearanceOf({ ...saved, colorMode: 'auto' }), r)).toContain('modo');
    expect(saved.logo).not.toBeNull(); // lo guardado no cambia hasta «Guardar»
    // Restaurar sobre algo que ya es de fábrica no deja cambios pendientes.
    expect(appearanceChanges(appearanceOf(DEFAULT_SETTINGS), restoredAppearance(appearanceOf(DEFAULT_SETTINGS)))).toEqual([]);
    // El objeto de fábrica no se comparte (editar el borrador no ensucia DEFAULT_THEME).
    r.theme.primary = '#000000';
    expect(DEFAULT_THEME.primary).not.toBe('#000000');
  });

  it('guardar valida como la configuración: el nombre no puede quedar vacío', () => {
    expect(settingsProblem(withAppearance(saved, { ...appearanceOf(saved), businessName: '  ' }))).toMatch(/obligatorio/);
    expect(settingsProblem(withAppearance(saved, restoredAppearance(appearanceOf(saved))))).toBeNull();
  });

  it('la venta de muestra arma un ticket con la marca del borrador', () => {
    const sale = sampleSale();
    expect(sale.lines.reduce((x, l) => x + l.lineTotalCents, 0)).toBe(sale.totalCents);
    expect(sale.subtotalCents + sale.taxCents).toBe(sale.totalCents);
    const t = ticketModel(sale, withAppearance(saved, { ...appearanceOf(saved), ticketFooter: 'Hasta mañana' }), () => 'hoy');
    expect(t.header[0]).toBe('Bodega Rosita');
    expect(t.logo).toBe(saved.logo);
    expect(t.footer.join(' ')).toContain('Hasta mañana');
  });

  it('un tema listo se elige con un toque, se ajusta y el modo se guarda (bloque 141)', () => {
    const a = appearanceOf(saved);
    const oceano = THEME_PRESETS.find((p) => p.id === 'oceano')!;
    const draft = { ...a, theme: { ...oceano.light }, themeDark: { ...oceano.dark }, colorMode: 'auto' as const };
    expect(presetOf(draft.theme, draft.themeDark)?.id).toBe('oceano');
    expect(appearanceChanges(a, draft)).toEqual(['colores', 'modo']);
    // Ajustar un color después: ya no es el tema listo, pero se guarda igual.
    const tuned = { ...draft, themeDark: { ...draft.themeDark, primary: '#93c5fd' } };
    expect(presetOf(tuned.theme, tuned.themeDark)).toBeNull();
    const next = withAppearance(saved, tuned);
    expect(next.colorMode).toBe('auto');
    expect(next.themeDark.primary).toBe('#93c5fd');
    expect(activeTheme(next, true).primary).toBe('#93c5fd');
    expect(activeTheme(next, false)).toEqual(oceano.light);
    expect(settingsProblem(next)).toBeNull();
  });

  it('el estilo cuenta como cambio, se guarda y «Restaurar todo» lo vuelve de fábrica (bloque 142)', () => {
    const a = appearanceOf(saved);
    const style: Style = { corners: 'redondas', density: 'amplia', cashButtons: 'enorme', cartList: 'compacta' };
    const draft = { ...a, style };
    expect(appearanceChanges(a, draft)).toEqual(['estilo']);
    const next = withAppearance(saved, draft);
    expect(next.style).toEqual(draft.style);
    expect(next.ruc).toBe(saved.ruc);
    draft.style.corners = 'rectas';
    expect(next.style.corners).toBe('redondas'); // copia, no referencia
    const r = restoredAppearance(appearanceOf(next));
    expect(r.style).toEqual(DEFAULT_STYLE);
    expect(appearanceChanges(appearanceOf(next), r)).toContain('estilo');
    // Cambiar un color nuevo (cabecera) cuenta como «colores».
    expect(appearanceChanges(a, { ...a, themeDark: { ...a.themeDark, header: '#000000' } })).toEqual(['colores']);
  });

  it('los textos editables cuentan como «textos», «Restaurar todo» los vuelve por defecto y se validan (bloque 144)', () => {
    const withTexts: Settings = { ...saved, texts: { ...DEFAULT_TEXTS, headerName: 'Rosita', moduleNames: { caja: 'Vender' } } };
    const a = appearanceOf(withTexts);
    expect(a.texts.moduleNames).toEqual({ caja: 'Vender' });
    expect(appearanceChanges(a, { ...a, texts: { ...a.texts, cashGreeting: 'Hola' } })).toEqual(['textos']);
    // Espacios de más o un nombre igual al de fábrica no cuentan como cambio.
    expect(appearanceChanges(a, { ...a, texts: { ...a.texts, headerName: ' Rosita ', moduleNames: { caja: 'Vender', vitrina: 'Vitrina' } } })).toEqual([]);
    // Editar el borrador no ensucia lo guardado.
    a.texts.moduleNames.equipo = 'Gente';
    expect(withTexts.texts.moduleNames.equipo).toBeUndefined();
    const r = restoredAppearance(a);
    expect(r.texts).toEqual(DEFAULT_TEXTS);
    expect(r.texts.moduleNames).not.toBe(DEFAULT_TEXTS.moduleNames);
    expect(settingsProblem(withAppearance(withTexts, { ...a, texts: { ...a.texts, moduleNames: { caja: 'Equipo' } } }))).toMatch(/no pueden llamarse igual/);
  });
});
