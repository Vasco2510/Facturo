import { describe, expect, it } from 'vitest';
import type { CatalogBaseItem } from './catalogBase';
import {
  EMPTY_CATALOG_FORM,
  canEditCatalog,
  catalogDuplicates,
  formFromItem,
  inputFromForm,
  inputFromItem,
  mergeCatalogItems,
  searchCatalog,
  sourceText,
} from './catalogEdit';
import { LocalRepository, MemoryStore } from '../data/localRepository';
import { PosError } from '../data/repository';
import { SupabaseRepository } from '../data/supabaseRepository';
import { FakeCloudDb } from '../data/testing/fakeCloudDb';

const item = (over: Partial<CatalogBaseItem>): CatalogBaseItem => ({
  id: 'a', source: 'off', sourceId: '7750182007269', barcode: '7750182007269', name: 'Agua', brand: 'San Luis', content: '750 ml',
  category: 'Bebidas', unit: 'und', igv: 'gravado', perishable: false, edited: false, hidden: false, updatedAt: '2026-12-20T10:00:00Z', ...over,
});

describe('quién corrige el catálogo base', () => {
  it('solo el dueño activo; la vendedora y el administrador solo miran', () => {
    expect(canEditCatalog({ role: 'owner', active: true })).toBe(true);
    expect(canEditCatalog({ role: 'owner', active: false })).toBe(false);
    expect(canEditCatalog({ role: 'admin', active: true })).toBe(false);
    expect(canEditCatalog({ role: 'vendedor', active: true })).toBe(false);
    expect(canEditCatalog(null)).toBe(false);
  });
});

describe('buscar', () => {
  const list = [
    item({}),
    item({ id: 'b', barcode: '7751111111116', name: 'Leche evaporada', brand: 'Gloria', content: '400 g', category: 'Lácteos', source: 'off' }),
    item({ id: 'c', barcode: undefined, name: 'Arroz extra', brand: 'Costeño', content: '750 g', category: 'Abarrotes', source: 'plantilla', edited: true }),
    item({ id: 'd', barcode: '7752222222220', name: 'Shampoo', brand: 'Sedal', content: undefined, category: 'Cuidado personal', source: 'obf', hidden: true }),
  ];
  it('por palabras sin tildes en nombre, marca, categoría y código; ordenado', () => {
    expect(searchCatalog(list, { text: 'leche gloria' }).items.map((i) => i.id)).toEqual(['b']);
    expect(searchCatalog(list, { text: 'lacteos' }).items.map((i) => i.id)).toEqual(['b']);
    expect(searchCatalog(list, { text: '77511' }).items.map((i) => i.id)).toEqual(['b']);
    expect(searchCatalog(list, { text: '' }).items.map((i) => i.id)).toEqual(['a', 'c', 'b']);
  });
  it('ocultos solo si se piden; filtros por fuente y corregidos; tope con el total', () => {
    expect(searchCatalog(list, { text: 'shampoo' }).total).toBe(0);
    expect(searchCatalog(list, { text: 'shampoo', showHidden: true }).items.map((i) => i.id)).toEqual(['d']);
    expect(searchCatalog(list, { text: '', source: 'plantilla' }).items.map((i) => i.id)).toEqual(['c']);
    expect(searchCatalog(list, { text: '', onlyEdited: true }).items.map((i) => i.id)).toEqual(['c']);
    expect(searchCatalog(list, { text: '' }, 2)).toMatchObject({ total: 3 });
    expect(searchCatalog(list, { text: '' }, 2).items).toHaveLength(2);
  });
  it('texto de la fuente', () => {
    expect(sourceText(list[2])).toBe('Plantilla de bodega · corregido');
    expect(sourceText(list[3])).toBe('Open Beauty Facts · oculto');
  });
});

describe('corregir', () => {
  it('formulario ↔ ficha, con las reglas de la base', () => {
    const f = formFromItem(item({ shelfLifeDays: 30, perishable: true }));
    expect(f).toMatchObject({ name: 'Agua', brand: 'San Luis', barcode: '7750182007269', shelfLifeDays: '30', perishable: true });
    expect(inputFromForm({ ...f, name: '  Agua mineral ' }, 'a')).toMatchObject({ item: { id: 'a', name: 'Agua mineral', shelfLifeDays: 30 } });
    expect(inputFromForm({ ...f, name: '' })).toEqual({ error: 'El nombre es obligatorio (hasta 120 letras)' });
    expect(inputFromForm({ ...f, barcode: '123' })).toEqual({ error: 'El código debe tener de 8 a 14 dígitos' });
    expect(inputFromForm({ ...f, shelfLifeDays: 'dos' })).toEqual({ error: 'La vida útil va en días (un número entero)' });
    expect(inputFromForm({ ...EMPTY_CATALOG_FORM, name: 'Pan francés', unit: 'kg' })).toEqual({ item: { name: 'Pan francés', unit: 'kg', igv: 'gravado', perishable: false } });
  });
  it('ocultar conserva todo lo demás', () => {
    expect(inputFromItem(item({}), { hidden: true })).toEqual({
      id: 'a', barcode: '7750182007269', name: 'Agua', brand: 'San Luis', content: '750 ml', category: 'Bebidas', unit: 'und', igv: 'gravado', perishable: false, hidden: true,
    });
  });
});

describe('duplicados y unir', () => {
  const plant = item({ id: 'p', source: 'plantilla', barcode: undefined, name: 'Arroz extra', brand: 'Costeño', content: '750 g', category: 'Abarrotes', shelfLifeDays: 365, perishable: true });
  const off = item({ id: 'o', barcode: '7750243000017', name: 'Arroz Extra', brand: 'Costeño', content: '750 g', category: undefined });
  it('agrupa por nombre completo sin mayúsculas ni tildes (solo visibles)', () => {
    expect(catalogDuplicates([plant, off, item({})]).map((g) => g.map((i) => i.id))).toEqual([['p', 'o']]);
    expect(catalogDuplicates([plant, { ...off, hidden: true }])).toEqual([]);
  });
  it('se queda con una, la completa con la otra y oculta la otra soltando su código', () => {
    const plan = mergeCatalogItems(off, plant);
    if ('error' in plan) throw new Error(plan.error);
    expect(plan.keep).toMatchObject({ id: 'o', barcode: '7750243000017', category: 'Abarrotes', shelfLifeDays: 365, perishable: true, hidden: false });
    expect(plan.drop).toMatchObject({ id: 'p', hidden: true });
    // Al revés: la de la plantilla recibe el código de la otra (que lo suelta antes).
    const back = mergeCatalogItems(plant, off);
    if ('error' in back) throw new Error(back.error);
    expect(back.keep).toMatchObject({ id: 'p', barcode: '7750243000017', category: 'Abarrotes' });
    expect(back.drop.barcode).toBeUndefined();
  });
  it('con códigos distintos no se unen', () => {
    expect(mergeCatalogItems(off, item({ id: 'x', barcode: '7759999999990' }))).toEqual({ error: 'Tienen códigos distintos: son productos distintos (si una sobra, ocúltala)' });
    expect(mergeCatalogItems(off, off)).toEqual({ error: 'Elige dos fichas distintas' });
  });
});

describe('repositorio: corregir el catálogo base', () => {
  it('local: avisa que vive en la nube', async () => {
    await expect(new LocalRepository(new MemoryStore()).saveCatalogBaseItem({ name: 'X' }, 'Dueña')).rejects.toBeInstanceOf(PosError);
  });

  it('nube: el dueño corrige (queda corregido), oculta, agrega y une; la vendedora no', async () => {
    const db = new FakeCloudDb();
    db.tables.catalog_base = [
      { id: 'p', source: 'plantilla', source_id: 'arroz', barcode: null, name: 'Arroz extra', brand: 'Costeño', content: '750 g', category: 'Abarrotes', unit: 'und', igv_kind: 'gravado', perishable: false, edited: false, hidden: false, updated_at: '2026-12-20T10:00:00Z' },
      { id: 'o', source: 'off', source_id: '7750243000017', barcode: '7750243000017', name: 'Arroz Extra', brand: 'Costeño', content: '750 g', category: null, unit: 'und', igv_kind: 'gravado', perishable: false, edited: false, hidden: false, updated_at: '2026-12-20T10:00:00Z' },
    ];
    const repo = new SupabaseRepository(db);
    const all = await repo.listCatalogBase();
    const [plant, off] = [all.find((i) => i.id === 'p')!, all.find((i) => i.id === 'o')!];

    await repo.saveCatalogBaseItem(inputFromItem(off, { name: 'Arroz extra superior' }), 'Dueña');
    expect(await repo.findCatalogBase('7750243000017')).toMatchObject({ name: 'Arroz extra superior', edited: true });
    // Un código que ya tiene otro ítem no se repite.
    await expect(repo.saveCatalogBaseItem(inputFromItem(plant, { barcode: '7750243000017' }), 'Dueña')).rejects.toThrow(/ya está en otro producto/);

    const plan = mergeCatalogItems(plant, (await repo.listCatalogBase()).find((i) => i.id === 'o')!);
    if ('error' in plan) throw new Error(plan.error);
    await repo.saveCatalogBaseItem(plan.drop, 'Dueña');
    await repo.saveCatalogBaseItem(plan.keep, 'Dueña');
    expect(await repo.findCatalogBase('7750243000017')).toMatchObject({ id: 'p', name: 'Arroz extra' });
    const dropped = (await repo.listCatalogBase()).find((i) => i.id === 'o');
    expect(dropped?.hidden).toBe(true);
    expect(dropped?.barcode).toBeUndefined();

    const id = await repo.saveCatalogBaseItem({ name: 'Chifle', barcode: '7753333333335' }, 'Dueña');
    expect((await repo.listCatalogBase()).find((i) => i.id === id)).toMatchObject({ source: 'manual', edited: true, name: 'Chifle' });
    await expect(repo.saveCatalogBaseItem({ name: '' }, 'Dueña')).rejects.toThrow(/nombre es obligatorio/);

    db.stock.addMember('u-vanesa', 'Vanesa', 'vendedor');
    db.userId = 'u-vanesa';
    await expect(repo.saveCatalogBaseItem(inputFromItem(plant, { name: 'Otro' }), 'Vanesa')).rejects.toThrow(/Solo el dueño/);
    // Pero sí lo lee.
    expect((await repo.listCatalogBase()).length).toBe(3);
  });
});
