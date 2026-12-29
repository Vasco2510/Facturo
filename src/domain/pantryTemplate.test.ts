import { describe, expect, it } from 'vitest';
import { resolveProductSave } from './productSave';
import { KNOWN_BRANDS, KNOWN_CATEGORIES } from './productDictation';
import { PANTRY_NOTE, PANTRY_TEMPLATE, pantryGroups, pantryKey, pantryLabel, pantryProductInputs } from './pantryTemplate';
import { productLabel } from './productProfile';
import { isValidGS1 } from './barcode';
import type { Product } from './types';
import { LocalRepository, MemoryStore } from '../data/localRepository';
import { searchProducts } from './search';

const existing = (over: Partial<Product>): Product => ({ id: 'x', barcode: '7750000000001', name: 'Gaseosa', priceCents: 250, stock: 3, unit: 'und', active: true, minStock: 0, ...over });

describe('plantilla de bodega peruana', () => {
  it('tiene unos 300 productos o más, sin duplicados por nombre completo', () => {
    expect(PANTRY_TEMPLATE.length).toBeGreaterThanOrEqual(300);
    const keys = PANTRY_TEMPLATE.map(pantryKey);
    const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
    expect(dup).toEqual([]);
  });

  it('usa solo marcas conocidas y categorías del dictado (nada inventado)', () => {
    const brands = new Set(KNOWN_BRANDS.map((b) => b.name));
    const cats = new Set(KNOWN_CATEGORIES);
    for (const it of PANTRY_TEMPLATE) {
      if (it.brand) expect(brands.has(it.brand), `${pantryLabel(it)}: marca ${it.brand}`).toBe(true);
      expect(cats.has(it.category), `${pantryLabel(it)}: categoría ${it.category}`).toBe(true);
    }
  });

  it('cada ítem es válido: nombre sin marca, kg sin contenido, vida útil solo en perecibles, verduras exoneradas', () => {
    for (const it of PANTRY_TEMPLATE) {
      expect(it.name.trim()).toBe(it.name);
      expect(it.name.length).toBeGreaterThan(2);
      if (it.brand) expect(it.name.toLowerCase().includes(it.brand.toLowerCase()), `${it.name} repite la marca`).toBe(false);
      if (it.unit === 'kg') expect(it.content).toBeUndefined();
      if (it.shelfLifeDays) expect(it.perishable).toBe(true);
      if (it.group === 'Verduras a granel' || it.group === 'Frutas a granel') expect(it).toMatchObject({ unit: 'kg', igv: 'exonerado', perishable: true });
    }
  });

  it('cubre las categorías pedidas', () => {
    const groups = pantryGroups().map((g) => g.label);
    for (const g of ['Gaseosas', 'Aguas y jugos', 'Fideos y pastas', 'Arroz, azúcar, aceite y sal', 'Embutidos', 'Lácteos', 'Limpieza', 'Golosinas', 'Galletas', 'Verduras a granel']) expect(groups).toContain(g);
    expect(pantryGroups().reduce((n, g) => n + g.items.length, 0)).toBe(PANTRY_TEMPLATE.length);
  });
});

describe('alta desde la plantilla', () => {
  it('crea inactivos, sin precio ni stock, con código interno válido y único, y la ficha completa', () => {
    const plan = pantryProductInputs(PANTRY_TEMPLATE, []);
    expect(plan.skipped).toEqual([]);
    expect(plan.inputs).toHaveLength(PANTRY_TEMPLATE.length);
    const codes = plan.inputs.map((i) => i.barcode);
    expect(new Set(codes).size).toBe(codes.length);
    for (const i of plan.inputs) {
      expect(i).toMatchObject({ active: false, priceCents: 0, stock: 0, minStock: 0, note: PANTRY_NOTE });
      expect(i.barcode).toMatch(/^200\d{10}$/);
      expect(isValidGS1(i.barcode)).toBe(true);
    }
    const g = plan.inputs.find((i) => productLabel(i) === 'Gaseosa Inca Kola 500 ml')!;
    expect(g).toMatchObject({ brand: 'Inca Kola', content: '500 ml', category: 'Bebidas', unit: 'und' });
    const papa = plan.inputs.find((i) => i.name === 'Papa blanca')!;
    expect(papa).toMatchObject({ unit: 'kg', igv: 'exonerado', perishable: true, shelfLifeDays: 10 });
  });

  it('pasa la validación del alta (resolveProductSave) uno tras otro, como el repositorio', () => {
    const { inputs } = pantryProductInputs(PANTRY_TEMPLATE, []);
    const products: Product[] = [];
    inputs.forEach((input, i) => {
      const r = resolveProductSave({ products, suppliers: [] }, input);
      if (!('kind' in r) || r.kind !== 'create') throw new Error(`${input.name}: ${'error' in r ? r.error : 'no crea'}`);
      expect(r.product.active).toBe(false);
      products.push({ ...r.product, id: `n${i}` });
    });
    expect(products).toHaveLength(inputs.length);
  });

  it('omite los que ya existen (activos o no) y sigue la numeración de códigos internos', () => {
    const have = [
      existing({ id: 'a', name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml' }),
      existing({ id: 'b', barcode: '2000000000017', name: 'Gaseosa Coca-Cola 1 L', active: false }),
    ];
    const chosen = PANTRY_TEMPLATE.filter((i) => ['Gaseosa'].includes(i.name) && ['Inca Kola', 'Coca-Cola'].includes(i.brand ?? '') && ['500 ml', '1 L'].includes(i.content ?? ''));
    expect(chosen).toHaveLength(4);
    const plan = pantryProductInputs(chosen, have);
    expect(plan.skipped.map((s) => s.label).sort()).toEqual(['Gaseosa Coca-Cola 1 L', 'Gaseosa Inca Kola 500 ml']);
    expect(plan.inputs.map((i) => productLabel(i)).sort()).toEqual(['Gaseosa Coca-Cola 500 ml', 'Gaseosa Inca Kola 1 L']);
    for (const i of plan.inputs) expect(have.some((p) => p.barcode === i.barcode)).toBe(false);
  });

  it('elegir dos veces el mismo ítem lo crea una sola vez', () => {
    const one = PANTRY_TEMPLATE[0];
    expect(pantryProductInputs([one, one], []).inputs).toHaveLength(1);
  });
});

describe('alta por el repositorio (importProducts)', () => {
  it('guarda toda la plantilla inactiva, sin precio ni stock, y los productos inactivos no salen en la búsqueda de la Caja', async () => {
    let n = 0;
    const repo = new LocalRepository(new MemoryStore(), { newId: () => `id${++n}` });
    const before = (await repo.listProducts()).length;
    const plan = pantryProductInputs(PANTRY_TEMPLATE, await repo.listProducts());
    const saved = await repo.importProducts(plan.inputs, 'Dueño');
    expect(saved).toHaveLength(PANTRY_TEMPLATE.length);
    expect(saved.every((p) => !p.active && p.priceCents === 0 && p.stock === 0 && p.note === PANTRY_NOTE)).toBe(true);
    expect((await repo.listProducts()).length).toBe(before + saved.length);
    // Una segunda vez no crea nada: todo ya está.
    expect(pantryProductInputs(PANTRY_TEMPLATE, await repo.listProducts()).inputs).toEqual([]);
    expect(searchProducts(saved, 'Inca Kola 500')).toEqual([]);
  });
});
