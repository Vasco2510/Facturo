import { describe, expect, it } from 'vitest';
import { catalogCredit, catalogItemFromRow, catalogItemToRow, cleanCatalogItem, isCatalogImage } from './catalogBase';

describe('limpiar un ítem del catálogo base (mismas reglas que la base)', () => {
  it('solo el nombre basta; lo vacío se quita y lo de fábrica se completa', () => {
    expect(cleanCatalogItem({ name: '  Agua ', brand: ' ', content: '' })).toEqual({ item: { name: 'Agua', unit: 'und', igv: 'gravado', perishable: false } });
  });
  it('rechaza lo que la base rechazaría', () => {
    expect(cleanCatalogItem({ name: ' ' })).toEqual({ error: 'El nombre es obligatorio (hasta 120 letras)' });
    expect(cleanCatalogItem({ name: 'Agua', barcode: '12ab' })).toEqual({ error: 'El código debe tener de 8 a 14 dígitos' });
    expect(cleanCatalogItem({ name: 'Agua', brand: 'x'.repeat(61) })).toHaveProperty('error');
    expect(cleanCatalogItem({ name: 'Agua', shelfLifeDays: 0 })).toEqual({ error: 'La vida útil es de 1 a 3650 días' });
    expect(cleanCatalogItem({ name: 'Agua', shelfLifeDays: 2.5 })).toHaveProperty('error');
  });
  it('con vida útil es perecible', () => {
    expect(cleanCatalogItem({ name: 'Perejil', unit: 'kg', shelfLifeDays: 5 })).toMatchObject({ item: { perishable: true, shelfLifeDays: 5 } });
  });
});

describe('filas de la base', () => {
  const row = {
    id: 'u1', source: 'off', source_id: '7750182007269', barcode: '7750182007269', name: 'Agua', brand: 'San Luis', content: '750 ml',
    category: 'Bebidas', unit: 'und', igv_kind: 'gravado', perishable: false, shelf_life_days: null,
    image_url: 'https://images.openfoodfacts.org/images/products/775/018/200/7269/front_en.20.200.jpg', edited: false, hidden: false,
    updated_at: '2026-12-20T10:00:00Z',
  };
  it('fila → ítem', () => {
    expect(catalogItemFromRow(row)).toMatchObject({ id: 'u1', source: 'off', barcode: '7750182007269', brand: 'San Luis', unit: 'und', edited: false });
    expect(catalogItemFromRow(row).imageUrl).toBe(row.image_url);
  });
  it('desconfía: foto de otro sitio, fuente o IGV raros vuelven a lo seguro', () => {
    const i = catalogItemFromRow({ ...row, image_url: 'https://malo.test/x.jpg', source: 'zz', igv_kind: 'raro', unit: 'lt' });
    expect(i).toMatchObject({ source: 'manual', igv: 'gravado', unit: 'und' });
    expect(i.imageUrl).toBeUndefined();
  });
  it('ítem → argumento de save_catalog_base_item', () => {
    expect(catalogItemToRow({ id: 'u1', name: 'Agua', igv: 'exonerado', hidden: true })).toEqual({
      id: 'u1', barcode: null, name: 'Agua', brand: null, content: null, category: null, unit: 'und', igv_kind: 'exonerado',
      perishable: false, shelf_life_days: null, hidden: true,
    });
  });
  it('fotos y cita de la fuente', () => {
    expect(isCatalogImage('https://images.openbeautyfacts.org/images/x.jpg')).toBe(true);
    expect(isCatalogImage('http://images.openfoodfacts.org/x.jpg')).toBe(false);
    expect(catalogCredit({ source: 'off' })).toBe('Datos: Open Food Facts (ODbL)');
    expect(catalogCredit({ source: 'plantilla' })).toBe('');
  });
});
