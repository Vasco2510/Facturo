import { describe, expect, it } from 'vitest';
import { catalogToCsv } from './catalogExport';
import { parseProductCsv } from './csvImport';
import { planImport } from './importPlan';
import {
  casesFor, casesText, cleanProfile, EMPTY_PROFILE_TEXT, parseProfileText, productLabel, profileChangeParts, profileToText, roomToMax, sunatUnitOf, withProfile,
} from './productProfile';
import { resolveProductSave } from './productSave';
import { searchProducts } from './search';
import type { Product } from './types';

const p = (over: Partial<Product> = {}): Product => ({ id: 'p1', barcode: '775', name: 'Gaseosa', priceCents: 250, stock: 10, unit: 'und', active: true, minStock: 0, ...over });
const access = { prices: true, stock: true, receive: true };

describe('cleanProfile', () => {
  it('limpia espacios, quita lo de siempre y deja solo lo que tiene valor', () => {
    const r = cleanProfile({ brand: '  Inca   Kola ', content: '', igv: 'gravado', perishable: false, sunatUnit: 'niu', aliases: [] }, { unit: 'und' });
    expect(r).toEqual({ profile: { brand: 'Inca Kola' } });
  });

  it('la vida útil implica perecible; un alias repetido (sin importar tildes ni mayúsculas) se descarta', () => {
    const r = cleanProfile({ shelfLifeDays: 30, aliases: ['Café', 'cafe', ' té '] }, { unit: 'und' });
    expect(r).toEqual({ profile: { perishable: true, shelfLifeDays: 30, aliases: ['Café', 'té'] } });
  });

  it('IGV exonerado e inafecto se guardan; unidad SUNAT distinta de la de siempre también', () => {
    expect(cleanProfile({ igv: 'exonerado', sunatUnit: 'bx' }, { unit: 'und' })).toEqual({ profile: { igv: 'exonerado', sunatUnit: 'BX' } });
    expect(cleanProfile({ igv: 'inafecto', sunatUnit: 'KGM' }, { unit: 'kg' })).toEqual({ profile: { igv: 'inafecto' } });
  });

  it('rechaza lo que no sirve, con el motivo', () => {
    const u = { unit: 'und' as const };
    expect(cleanProfile({ caseUnits: 1 }, u)).toMatchObject({ error: expect.stringContaining('unidades por caja') });
    expect(cleanProfile({ caseUnits: 12.5 }, u)).toMatchObject({ error: expect.stringContaining('unidades por caja') });
    expect(cleanProfile({ igv: 'raro' as never }, u)).toMatchObject({ error: expect.stringContaining('IGV') });
    expect(cleanProfile({ shelfLifeDays: 4000 }, u)).toMatchObject({ error: expect.stringContaining('vida útil') });
    expect(cleanProfile({ brand: 'x'.repeat(41) }, u)).toMatchObject({ error: expect.stringContaining('marca') });
    expect(cleanProfile({ sunatUnit: 'UNIDAD' }, u)).toMatchObject({ error: expect.stringContaining('SUNAT') });
    expect(cleanProfile({ aliases: Array.from({ length: 11 }, (_, i) => `a${i}`) }, u)).toMatchObject({ error: expect.stringContaining('alias') });
  });

  it('el stock máximo no puede ser menor que el mínimo y, por unidad, es entero; 0 = sin tope', () => {
    expect(cleanProfile({ maxStock: 5 }, { unit: 'und', minStock: 10 })).toMatchObject({ error: expect.stringContaining('stock máximo') });
    expect(cleanProfile({ maxStock: 5.5 }, { unit: 'und' })).toMatchObject({ error: expect.stringContaining('enteros') });
    expect(cleanProfile({ maxStock: 5.5 }, { unit: 'kg' })).toEqual({ profile: { maxStock: 5.5 } });
    expect(cleanProfile({ maxStock: 0 }, { unit: 'und', minStock: 10 })).toEqual({ profile: {} });
  });
});

describe('texto → ficha', () => {
  it('lee las celdas del archivo o del formulario con los mismos nombres', () => {
    const r = parseProfileText({ brand: 'Gloria', caseUnits: '24', igv: 'Exonerado', perishable: 'Sí', shelfLifeDays: '15', maxStock: '48,5', aliases: 'leche | tarro azul', sunatUnit: 'niu' });
    expect(r.errors).toEqual([]);
    expect(r.profile).toEqual({ brand: 'Gloria', caseUnits: 24, igv: 'exonerado', perishable: true, shelfLifeDays: 15, maxStock: 48.5, aliases: ['leche', 'tarro azul'], sunatUnit: 'NIU' });
  });

  it('un valor que no se entiende da su error; lo vacío no trae nada (o queda sin valor con all)', () => {
    expect(parseProfileText({ caseUnits: 'doce', igv: 'tal vez', perishable: 'quizá', shelfLifeDays: '1.5', maxStock: 'mucho' }).errors).toHaveLength(5);
    expect(parseProfileText({ brand: ' ' }).profile).toEqual({});
    expect(parseProfileText({ brand: '' }, { all: true }).profile).toMatchObject({ brand: undefined, caseUnits: undefined });
  });

  it('ida y vuelta con profileToText', () => {
    const prof = { brand: 'Gloria', content: '400 g', caseUnits: 24, igv: 'inafecto' as const, perishable: true, shelfLifeDays: 15, aliases: ['a', 'b'] };
    expect(parseProfileText(profileToText(prof)).profile).toEqual(prof);
    expect(profileToText({})).toEqual(EMPTY_PROFILE_TEXT);
  });
});

describe('ficha en el producto', () => {
  it('resolveProductSave guarda la ficha limpia y la quita al editar', () => {
    const created = resolveProductSave({ products: [], suppliers: [] }, { barcode: '1', name: 'Gaseosa', priceCents: 250, unit: 'und', active: true, brand: ' Inca Kola ', caseUnits: 12 });
    if (!('kind' in created) || created.kind !== 'create') throw new Error('debía crear');
    expect(created.product).toMatchObject({ brand: 'Inca Kola', caseUnits: 12 });
    const prev = p({ id: 'x', brand: 'Inca Kola', caseUnits: 12, location: 'A1' });
    const upd = resolveProductSave({ products: [prev], suppliers: [] }, { ...prev, brand: '', caseUnits: undefined });
    if (!('kind' in upd) || upd.kind !== 'update') throw new Error('debía editar');
    expect(upd.product.brand).toBeUndefined();
    expect(upd.product.caseUnits).toBeUndefined();
    expect(upd.product.location).toBe('A1');
    // Si sube el mínimo por encima del máximo, se rechaza.
    const withMax = p({ id: 'y', maxStock: 10 });
    expect(resolveProductSave({ products: [withMax], suppliers: [] }, { ...withMax, minStock: 20 })).toMatchObject({ error: expect.stringContaining('stock máximo') });
  });

  it('productLabel no repite lo que el nombre ya dice; la búsqueda encuentra por marca, contenido y alias', () => {
    expect(productLabel(p({ brand: 'Inca Kola', content: '500 ml' }))).toBe('Gaseosa Inca Kola 500 ml');
    expect(productLabel(p({ name: 'Gaseosa Inca Kola 500 ml', brand: 'Inca Kola', content: '500 ml' }))).toBe('Gaseosa Inca Kola 500 ml');
    const list = [p({ brand: 'Inca Kola', content: '500 ml', aliases: ['cola dorada'] }), p({ id: 'p2', barcode: '776', name: 'Galleta' })];
    expect(searchProducts(list, 'inca').map((x) => x.id)).toEqual(['p1']);
    expect(searchProducts(list, 'dorada').map((x) => x.id)).toEqual(['p1']);
    expect(searchProducts(list, '500 ml').map((x) => x.id)).toEqual(['p1']);
  });

  it('ayudas: unidad SUNAT por defecto, cajas y cuánto cabe hasta el máximo', () => {
    expect(sunatUnitOf(p())).toBe('NIU');
    expect(sunatUnitOf(p({ unit: 'kg' }))).toBe('KGM');
    expect(sunatUnitOf(p({ sunatUnit: 'BX' }))).toBe('BX');
    expect(casesFor(30, 12)).toEqual({ cases: 3, units: 36, extra: 6 });
    expect(casesFor(24, 12)).toEqual({ cases: 2, units: 24, extra: 0 });
    expect(casesFor(5, undefined)).toBeNull();
    expect(casesText(30, 12)).toBe('3 cajas x 12 (36 und)');
    expect(casesText(5, undefined)).toBe('5 und');
    expect(roomToMax(p({ stock: 10, maxStock: 48 }))).toBe(38);
    expect(roomToMax(p({ stock: 60, maxStock: 48 }))).toBe(0);
    expect(roomToMax(p())).toBeNull();
  });

  it('la bitácora dice qué campos de la ficha cambiaron', () => {
    expect(profileChangeParts(p(), p({ brand: 'Gloria', igv: 'exonerado', perishable: true }))).toEqual(['marca: Gloria', 'igv: exonerado', 'perecible: sí']);
    expect(profileChangeParts(p({ brand: 'A' }), p({ brand: 'A' }))).toEqual([]);
    expect(withProfile({ x: 1, brand: 'viejo' }, { content: '1 kg' })).toEqual({ x: 1, content: '1 kg' });
  });
});

describe('importar y exportar con las columnas de la ficha', () => {
  it('el catálogo exportado se vuelve a importar sin cambios (ida y vuelta)', () => {
    const products = [
      p({ brand: 'Inca Kola', content: '500 ml', note: 'La trae el de los lunes; fría', caseUnits: 12, igv: 'exonerado', perishable: true, shelfLifeDays: 90, location: 'Pasillo 2', maxStock: 48, aliases: ['cola', 'gaseosa negra'], sunatUnit: 'BX' }),
      p({ id: 'p2', barcode: '776', name: 'Papa', unit: 'kg', igv: 'exonerado' }),
    ];
    const parsed = parseProductCsv(catalogToCsv(products, []));
    if ('error' in parsed) throw new Error(parsed.error);
    expect(parsed.rows[0].errors).toEqual([]);
    const plan = planImport(parsed.rows, products, 'conteo', access);
    expect(plan.counts).toMatchObject({ igual: 2, cambia: 0, error: 0 });
  });

  it('un archivo con marca, IGV y caja crea el producto con su ficha y actualiza uno existente con el antes y el después', () => {
    const csv = 'codigo;nombre;precio;marca;contenido;unidades_caja;igv;perecible;vida_util_dias;ubicacion;stock_maximo;alias;unidad_sunat;nota\n'
      + '900;Leche;4.50;Gloria;400 g;24;gravado;si;180;A1;96;tarro|evaporada;;De la oferta\n'
      + '775;;;Inca Kola;;12;exonerado;;;;;;;\n';
    const parsed = parseProductCsv(csv);
    if ('error' in parsed) throw new Error(parsed.error);
    const plan = planImport(parsed.rows, [p()], 'conteo', access);
    expect(plan.counts).toMatchObject({ nuevo: 1, cambia: 1, error: 0 });
    expect(plan.lines[0].create).toMatchObject({ brand: 'Gloria', content: '400 g', caseUnits: 24, perishable: true, shelfLifeDays: 180, location: 'A1', maxStock: 96, aliases: ['tarro', 'evaporada'], note: 'De la oferta' });
    expect(plan.lines[0].create).not.toHaveProperty('igv');
    expect(plan.lines[1].update).toMatchObject({ brand: 'Inca Kola', caseUnits: 12, igv: 'exonerado' });
    expect(plan.lines[1].changes.map((c) => [c.field, c.before, c.after])).toEqual([
      ['brand', '—', 'Inca Kola'],
      ['caseUnits', '—', '12'],
      ['igv', 'gravado', 'exonerado'],
    ]);
  });

  it('valores inválidos dan error en su fila (formato y reglas entre campos)', () => {
    const parsed = parseProductCsv('codigo;nombre;precio;igv;unidades_caja\n1;A;1;raro;doce\n');
    if ('error' in parsed) throw new Error(parsed.error);
    expect(parsed.rows[0].errors).toHaveLength(2);
    const parsed2 = parseProductCsv('codigo;minimo;stock_maximo\n775;20;5\n');
    if ('error' in parsed2) throw new Error(parsed2.error);
    const plan = planImport(parsed2.rows, [p()], 'conteo', access);
    expect(plan.counts.error).toBe(1);
    expect(plan.lines[0].errors[0]).toContain('stock máximo');
  });

  it('con solo columnas de la ficha basta (además del código)', () => {
    const parsed = parseProductCsv('codigo;marca\n775;Gloria\n');
    expect('rows' in parsed).toBe(true);
  });
});
