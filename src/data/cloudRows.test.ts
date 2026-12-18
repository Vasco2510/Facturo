import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../domain/settings';
import { appearanceVersionFromRow, cloudFileToDataUrl, dataUrlToBytes, isoOf, logoFileName, nameLookup, productFromRow, productPhotoPath, productSaveRow, settingsFromRow, settingsSaveArgs } from './cloudRows';

describe('filas de la nube', () => {
  it('una fila de catalog_products da el producto (numeric de Postgres puede llegar como texto)', () => {
    const p = productFromRow({
      id: 'p1', barcode: '775', name: 'Leche', price_cents: 420, cost_cents: null, stock: '12.500', unit: 'kg', active: true,
      category: '', plu: '1234', min_stock: '2.000', supplier_id: null, photo_path: null,
      alt_barcodes: ['775B'], wholesale: [{ min_qty: 10, price_cents: 380 }, { min_qty: '5.000', price_cents: 400 }], combo: [],
    });
    expect(p).toEqual({
      id: 'p1', barcode: '775', name: 'Leche', priceCents: 420, stock: 12.5, unit: 'kg', active: true, minStock: 2, plu: '1234',
      altBarcodes: ['775B'], wholesale: [{ minQty: 5, priceCents: 400 }, { minQty: 10, priceCents: 380 }],
    });
  });

  it('save_products recibe el producto completo; el stock solo al crear', () => {
    const base = { barcode: 'A', name: 'A', priceCents: 100, unit: 'und' as const, active: true, minStock: 0 };
    expect(productSaveRow(base, { initialStock: 3 })).toMatchObject({ id: null, alt_barcodes: [], wholesale: [], combo: [], stock: 3, stock_note: 'Stock inicial', cost_cents: null });
    const edit = productSaveRow({ ...base, id: 'p1', combo: [{ productId: 'p2', quantity: 2 }] });
    expect(edit).toMatchObject({ id: 'p1', combo: [{ product_id: 'p2', quantity: 2 }] });
    expect('stock' in edit).toBe(false);
  });

  it('configuración: columnas vacías ({}) toman los valores por defecto', () => {
    const s = settingsFromRow({ business_name: 'Bodega', theme: {}, theme_dark: {}, style: {}, texts: {}, typography: {}, scale: {}, color_mode: 'auto', min_margin_pct: '12.5' },
      [{ position: 2, product_id: 'b', label: null }, { position: 1, product_id: 'a', label: 'Pan' }], null);
    expect(s).toEqual({ ...DEFAULT_SETTINGS, businessName: 'Bodega', colorMode: 'auto', minMarginPct: 12.5, quickKeys: [{ productId: 'a', label: 'Pan' }, { productId: 'b' }] });
    expect(settingsFromRow(undefined, [], null)).toEqual(DEFAULT_SETTINGS);
  });

  it('save_settings: el logo solo viaja si cambió', () => {
    expect('logoPath' in (settingsSaveArgs(DEFAULT_SETTINGS, undefined).appearance as object)).toBe(false);
    expect(settingsSaveArgs(DEFAULT_SETTINGS, null).appearance).toMatchObject({ logoPath: null });
    expect(settingsSaveArgs({ ...DEFAULT_SETTINGS, quickKeys: [{ productId: 'a' }] }, 'logo.png')).toMatchObject({ appearance: { logoPath: 'logo.png' }, quick_keys: [{ product_id: 'a', label: null }] });
  });

  it('versión de la apariencia con el logo ya bajado', () => {
    const v = appearanceVersionFromRow({ id: 'v1', created_at: '2026-12-17 10:00:00+00', created_by_name: 'Dueña', reason: 'restaurada', restored_from: '2026-12-01T10:00:00+00:00', appearance: { logoPath: 'l.png', colorMode: 'oscuro' } },
      (p) => (p === 'l.png' ? 'data:image/png;base64,AAAA' : null));
    expect(v).toMatchObject({ id: 'v1', at: '2026-12-17T10:00:00.000Z', user: 'Dueña', reason: 'restaurada', from: '2026-12-01T10:00:00.000Z', appearance: { colorMode: 'oscuro', logo: 'data:image/png;base64,AAAA' } });
  });

  it('nombres de archivo válidos para los buckets y nombres del equipo', () => {
    const now = new Date('2026-12-17T10:20:30.400Z');
    expect(logoFileName('data:image/png;base64,AA', now, 'a/b.c-9')).toBe('logo-20261217102030-abc9.png');
    expect(logoFileName('data:image/jpeg;base64,AA', now, '')).toBe('logo-20261217102030-x.jpg');
    expect(productPhotoPath('0f6e2c1a-1111-4222-8333-444455556666', 'data:image/webp;base64,AA', now)).toBe(`0f6e2c1a-1111-4222-8333-444455556666/foto-${now.getTime()}.webp`);
    const nameOf = nameLookup([{ id: 'u1', display_name: 'Ana' }]);
    expect([nameOf('u1'), nameOf('u9'), nameOf(null)]).toEqual(['Ana', 'Usuario de la nube', 'Sistema']);
    expect(isoOf('mal')).toBe('mal');
  });

  it('data URL ↔ bytes (lo que sube y baja Storage)', () => {
    const url = 'data:image/png;base64,iVBORw0KGgo=';
    const { bytes, type } = dataUrlToBytes(url);
    expect(type).toBe('image/png');
    expect([...bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(cloudFileToDataUrl(bytes, type)).toBe(url);
    expect(() => dataUrlToBytes('no')).toThrow();
  });
});
