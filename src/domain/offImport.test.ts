import { describe, expect, it } from 'vitest';
import { cleanCatalogItem } from './catalogBase';
import { buildCatalogRows, catalogLoadSql, categoryFromTags, rowFromDump, rowFromPantry, type OffDumpRow } from './offImport';
import { PANTRY_TEMPLATE } from './pantryTemplate';

const agua: OffDumpRow = {
  source: 'off', code: '7750182007269', product_name: 'Agua san Luis', brands: 'San Luis', quantity: '750ml',
  categories_tags: 'en:beverages,en:waters,en:mineral-waters',
  image_small_url: 'https://images.openfoodfacts.org/images/products/775/018/200/7269/front_en.20.200.jpg', last_modified_t: '1700000000',
};

describe('categorías de Open Food Facts → las nuestras', () => {
  it('por la etiqueta más específica', () => {
    expect(categoryFromTags('en:beverages,en:waters')).toBe('Bebidas');
    expect(categoryFromTags('en:snacks,en:sweet-snacks,en:biscuits')).toBe('Galletas');
    expect(categoryFromTags('en:dairies,en:fermented-milk-products,en:yogurts')).toBe('Lácteos');
    expect(categoryFromTags('en:meats,en:prepared-meats,en:hams')).toBe('Embutidos');
    expect(categoryFromTags('en:cosmetic-products,en:shampoos')).toBe('Cuidado personal');
    expect(categoryFromTags('en:beverages,en:alcoholic-beverages,en:beers')).toBe('Licores');
  });
  it('en inglés manda la última palabra: chocolate con leche no es lácteo', () => {
    expect(categoryFromTags('en:chocolates,en:milk-chocolates')).toBe('Golosinas');
    expect(categoryFromTags('en:dairies,en:chocolate-milks')).toBe('Lácteos');
  });
  it('sin etiquetas que calcen: nada', () => {
    expect(categoryFromTags('')).toBeUndefined();
    expect(categoryFromTags('en:xyz')).toBeUndefined();
  });
});

describe('una fila de la descarga', () => {
  it('nombre sin la marca, contenido medido, categoría, foto y fecha', () => {
    expect(rowFromDump(agua)).toEqual({
      row: {
        source: 'off', source_id: '7750182007269', barcode: '7750182007269', name: 'Agua', brand: 'San Luis', content: '750 ml',
        category: 'Bebidas', unit: 'und', igv_kind: 'gravado', perishable: false, image_url: agua.image_small_url,
        source_updated_at: '2023-11-14T22:13:20.000Z',
      },
    });
  });
  it('sin etiquetas, la categoría sale del nombre', () => {
    const r = rowFromDump({ source: 'off', code: '7750000000017', product_name: 'Galleta soda', brands: 'Field' });
    expect(r).toMatchObject({ row: { category: 'Galletas' } });
  });
  it('contenido sacado del nombre; sin unidad no cuenta; restos sueltos fuera', () => {
    expect(rowFromDump({ source: 'off', code: '7750000000048', product_name: 'Salted Giant Corn 500 g', brands: 'Inka Corn' }))
      .toMatchObject({ row: { name: 'Salted Giant Corn', content: '500 g' } });
    const r = rowFromDump({ source: 'off', code: '7750000000055', product_name: 'Nutrek', brands: 'GoLife', quantity: '660' });
    expect('row' in r && r.row.content).toBeFalsy();
    expect(rowFromDump({ source: 'off', code: '7750000000062', product_name: 'Ginseng Maca x', quantity: '300 ml' }))
      .toMatchObject({ row: { name: 'Ginseng Maca', content: '300 ml' } });
    expect(rowFromDump({ source: 'off', code: '7750000000079', product_name: 'tr' })).toEqual({ skip: 'sin_nombre' });
  });
  it('fruta fresca: exonerada del IGV', () => {
    expect(rowFromDump({ source: 'off', code: '7750000000024', product_name: 'Arándanos', categories_tags: 'en:fresh-fruits,en:blueberries' }))
      .toMatchObject({ row: { category: 'Frutas y verduras', igv_kind: 'exonerado' } });
  });
  it('descarta sin nombre ni marca, y códigos raros; no acepta fotos de otro sitio', () => {
    expect(rowFromDump({ source: 'off', code: '7750000000031' })).toEqual({ skip: 'sin_nombre' });
    expect(rowFromDump({ source: 'off', code: '12ab', product_name: 'X' })).toEqual({ skip: 'codigo_invalido' });
    const r = rowFromDump({ ...agua, image_small_url: 'https://malo.test/x.jpg', image_url: undefined });
    expect('row' in r && r.row.image_url).toBeFalsy();
  });
  it('cada fila pasa las reglas del catálogo base (las mismas de la base)', () => {
    const r = rowFromDump(agua);
    if (!('row' in r)) throw new Error('fila');
    expect(cleanCatalogItem({ name: r.row.name, barcode: r.row.barcode, brand: r.row.brand, content: r.row.content, category: r.row.category })).toHaveProperty('item');
  });
});

describe('todo junto', () => {
  it('junta códigos repetidos quedándose con la ficha más completa y suma la plantilla', () => {
    const pobre: OffDumpRow = { source: 'obf', code: agua.code, product_name: 'Agua' };
    const b = buildCatalogRows([pobre, agua, { source: 'off', code: '7750000000031' }], PANTRY_TEMPLATE.slice(0, 3));
    expect(b.rows.filter((r) => r.barcode === agua.code)).toHaveLength(1);
    expect(b.rows.find((r) => r.barcode === agua.code)).toMatchObject({ source: 'off', brand: 'San Luis' });
    expect(b.summary).toMatchObject({ leidas: 3, descartadas: { sin_nombre: 1, codigo_invalido: 0 }, codigos_repetidos: 1, de_la_plantilla: 3 });
    expect(b.rows.filter((r) => r.source === 'plantilla')).toHaveLength(3);
  });
  it('la plantilla entra completa, sin código y con claves únicas', () => {
    const rows = PANTRY_TEMPLATE.map(rowFromPantry);
    expect(new Set(rows.map((r) => r.source_id)).size).toBe(rows.length);
    expect(rows.every((r) => !r.barcode && r.name && r.category)).toBe(true);
    expect(rows.every((r) => 'item' in cleanCatalogItem({ name: r.name, brand: r.brand, content: r.content, category: r.category, unit: r.unit, shelfLifeDays: r.shelf_life_days }))).toBe(true);
  });
  it('el SQL de carga va por partes y no deja escapar el delimitador', () => {
    const b = buildCatalogRows([{ ...agua, product_name: 'Agua $catalogo$ rara' }], []);
    const parts = catalogLoadSql(b.rows, 1);
    expect(parts).toHaveLength(1);
    expect(parts[0].startsWith('select import_catalog_base($catalogo$[')).toBe(true);
    expect(parts[0].match(/\$catalogo\$/g)).toHaveLength(2);
    expect(catalogLoadSql(PANTRY_TEMPLATE.map(rowFromPantry), 100).length).toBe(Math.ceil(PANTRY_TEMPLATE.length / 100));
  });
});
