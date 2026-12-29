import { describe, expect, it } from 'vitest';
import { APP_ICON_SIZES, ICON_SAFE_ZONE, SHORT_NAME_MAX, appIconSource, buildAppManifest, iconInitial, letterIconSpec, logoPlacement } from './appIcon';
import { DEFAULT_THEME, contrastRatio } from './theme';
import { APPEARANCE_SECTIONS } from './appearance';

const theme = { primary: '#0f766e', background: '#f8fafc' };
const png = (n: number) => `data:image/png;base64,ICON${n}`;

describe('Ícono de la app (bloque 145)', () => {
  it('usa el logo si hay y si no la inicial', () => {
    expect(appIconSource('data:image/png;base64,AAAA')).toBe('logo');
    expect(appIconSource(null)).toBe('inicial');
  });

  it('toma la primera letra o número del nombre, en mayúscula', () => {
    expect(iconInitial('bodega Rosita')).toBe('B');
    expect(iconInitial('  ñaño market')).toBe('Ñ');
    expect(iconInitial('¡Él!')).toBe('É');
    expect(iconInitial('7 Hermanos')).toBe('7');
    expect(iconInitial('   ')).toBe('F');
    expect(iconInitial('***')).toBe('F');
  });

  it('el ícono de letra usa el color principal y una letra legible, dentro de la zona segura', () => {
    for (const size of APP_ICON_SIZES) {
      const s = letterIconSpec('Bodega', DEFAULT_THEME, size);
      expect(s.background).toBe(DEFAULT_THEME.primary);
      expect(s.letter).toBe('B');
      expect(s.center).toBe(size / 2);
      expect(s.fontSize).toBeLessThanOrEqual(size * ICON_SAFE_ZONE);
      expect(contrastRatio(s.foreground, s.background)).toBeGreaterThanOrEqual(4.5);
    }
    expect(letterIconSpec('x', { primary: '#fde047' }, 192).foreground).toBe('#0f172a'); // amarillo: letra oscura
  });

  it('centra el logo sin deformarlo dentro de la zona segura', () => {
    expect(logoPlacement(256, 128, 512)).toEqual({ x: 51, y: 154, width: 410, height: 205 });
    expect(logoPlacement(100, 100, 192)).toEqual({ x: 19, y: 19, width: 154, height: 154 });
    const odd = logoPlacement(0, 0, 192);
    expect(odd.width).toBe(odd.height);
  });

  it('arma el manifest con nombre, colores y los dos íconos', () => {
    const m = buildAppManifest({ businessName: 'Bodega Rosita', shortName: 'Rosita', theme, origin: 'https://tienda.app', icons: { 192: png(192), 512: png(512) } });
    expect(m).toEqual({
      name: 'Bodega Rosita',
      short_name: 'Rosita',
      start_url: 'https://tienda.app/',
      scope: 'https://tienda.app/',
      display: 'standalone',
      background_color: '#f8fafc',
      theme_color: '#0f766e',
      lang: 'es',
      icons: [
        { src: png(192), sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
        { src: png(512), sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      ],
    });
    expect(JSON.parse(JSON.stringify(m))).toEqual(m);
  });

  it('las rutas van completas y respetan la base del build', () => {
    const m = buildAppManifest({ businessName: 'X', theme, origin: 'https://a.b/', base: '/caja/', icons: { 192: png(1) } });
    expect(m.start_url).toBe('https://a.b/caja/');
    expect(m.scope).toBe('https://a.b/caja/');
    expect(m.icons).toHaveLength(1);
  });

  it('nombre corto: el de la cabecera o el del negocio, recortado; vacío = Facturo', () => {
    expect(buildAppManifest({ businessName: 'Minimarket Los Andes del Sur', theme, origin: 'https://a.b', icons: {} }).short_name).toHaveLength(SHORT_NAME_MAX);
    expect(buildAppManifest({ businessName: 'Rosita', shortName: '  ', theme, origin: 'https://a.b', icons: {} }).short_name).toBe('Rosita');
    const empty = buildAppManifest({ businessName: '  ', theme, origin: 'https://a.b', icons: {} });
    expect(empty.name).toBe('Facturo');
    expect(empty.short_name).toBe('Facturo');
  });

  it('sin íconos dibujados deja el ícono de siempre', () => {
    const m = buildAppManifest({ businessName: 'X', theme, origin: 'https://a.b', icons: {} });
    expect(m.icons).toEqual([{ src: 'https://a.b/icon.svg', sizes: 'any', type: 'image/svg+xml' }]);
  });

  it('la sección Ícono ya no dice «Pronto»', () => {
    expect(APPEARANCE_SECTIONS.find((s) => s.id === 'icono')?.pendingBlock).toBeUndefined();
  });
});
