import { describe, expect, it } from 'vitest';
import { PANTRY_TEMPLATE, pantryProductInputs } from './pantryTemplate';
import { applyCodeChange, initialRegisterState, planSave, scanCode, type RegisterState } from './productRegister';
import { applyLookupInfo, associateModes, associateProduct, fromTemplateItem, matchScore, queryFromInfo, templateMatches } from './registerProposal';
import { parseOffProduct } from './productLookup';
import { resolveProductSave } from './productSave';
import { LocalRepository, MemoryStore } from '../data/localRepository';
import type { Product } from './types';

const REAL = '7751271000000';
const gaseosa = PANTRY_TEMPLATE.filter((i) => i.name === 'Gaseosa' && i.brand === 'Inca Kola');
// Productos como los crea la plantilla: inactivos, sin precio, con código interno 200…
const created = (items: typeof PANTRY_TEMPLATE) => pantryProductInputs(items, []).inputs.map((p, i): Product => ({ ...p, id: `t${i}`, stock: 0, minStock: 0 }));
const info = parseOffProduct({ status: 1, product: { product_name: 'Inca Kola Gaseosa 500ml', brands: 'Inca Kola', quantity: '500 ml' } }, REAL, ['Bebidas'])!;

describe('cruce con la plantilla', () => {
  it('la ficha de afuera encuentra el producto de la plantilla ya creado (mismo nombre, marca y contenido)', () => {
    const products = created(gaseosa);
    const m = templateMatches(queryFromInfo(info), products);
    expect(m[0]).toMatchObject({ kind: 'product', mode: 'replace', modes: ['replace', 'extra'] });
    expect((m[0] as { product: Product }).product).toMatchObject({ brand: 'Inca Kola', content: '500 ml', active: false });
  });
  it('un contenido o una marca distintos no se cruzan', () => {
    const products = created(gaseosa);
    const p500 = products.find((p) => p.content === '500 ml')!;
    expect(matchScore({ name: 'Gaseosa', brand: 'Inca Kola', content: '1 L' }, p500)).toBe(0);
    expect(matchScore({ name: 'Gaseosa', brand: 'Coca-Cola', content: '500 ml' }, p500)).toBe(0);
    expect(templateMatches({ name: 'Detergente', brand: 'Bolívar', content: '2 kg' }, products).every((m) => m.kind !== 'product')).toBe(true);
  });
  it('«0.5 L» y «500 ml» son el mismo contenido', () => {
    const p = created(gaseosa).find((x) => x.content === '500 ml')!;
    expect(matchScore({ name: 'Gaseosa', brand: 'Inca Kola', content: '0.5 L' }, p)).toBeGreaterThan(0.75);
  });
  it('si todavía no se creó, propone el ítem de la plantilla (y no repite el que ya existe)', () => {
    const m = templateMatches({ name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml' }, []);
    expect(m[0]).toMatchObject({ kind: 'item', item: { name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml' } });
    const have = created(PANTRY_TEMPLATE.filter((i) => i.name === 'Gaseosa' && i.brand === 'Inca Kola' && i.content === '500 ml'));
    expect(templateMatches({ name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml' }, have).filter((x) => x.kind === 'item')).toHaveLength(0);
  });
  it('un producto con código real que no es de la plantilla no se propone (eso es un duplicado)', () => {
    const real: Product = { id: 'r', barcode: '7750182000000', name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml', priceCents: 250, stock: 5, unit: 'und', active: true, minStock: 0 };
    expect(templateMatches({ name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml' }, [real]).filter((m) => m.kind === 'product')).toEqual([]);
  });
  it('sin nombre no hay candidatos', () => {
    expect(templateMatches({ name: '  ' }, created(gaseosa))).toEqual([]);
  });
});

describe('armado de la ficha', () => {
  it('con la ficha de afuera llena nombre, marca, contenido y categoría, y cita la fuente en la nota', () => {
    const s0 = scanCode(initialRegisterState(), REAL, [], []);
    expect(s0.step).toBe('dictar');
    const s = applyLookupInfo(s0, info);
    expect(s).toMatchObject({ step: 'revisar', fromLookup: true, form: { name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml', category: 'Bebidas', note: 'Datos: Open Food Facts (ODbL)' } });
    expect(s.marks).toMatchObject({ name: 'media', brand: 'media' });
    // El precio sigue vacío: lo pone la persona.
    expect(s.form.price).toBe('');
    expect(planSave(s, { products: [], suppliers: [], canReceive: true, canChangePrice: true })).toEqual({ error: 'Falta el precio de venta' });
  });
  it('no pisa lo que la persona ya corrigió a mano', () => {
    let s: RegisterState = scanCode(initialRegisterState(), REAL, [], []);
    s = { ...s, form: { ...s.form, name: 'Mi gaseosa' }, marks: { name: 'editado' } };
    expect(applyLookupInfo(s, info).form.name).toBe('Mi gaseosa');
  });
  it('con la foto confirmada la nota también la cita', () => {
    const s = applyLookupInfo(scanCode(initialRegisterState(), REAL, [], []), info, true);
    expect(s.form.note).toContain('Foto: Open Food Facts');
  });
  it('un ítem de la plantilla sin crear llena la ficha con ese código', () => {
    const item = PANTRY_TEMPLATE.find((i) => i.name === 'Gaseosa' && i.brand === 'Inca Kola' && i.content === '500 ml')!;
    const s = fromTemplateItem(scanCode(initialRegisterState(), REAL, [], []), item);
    expect(s).toMatchObject({ step: 'revisar', barcode: REAL, form: { name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml' } });
  });
});

describe('asociar el código real a un producto de la plantilla', () => {
  const ctx = (products: Product[]) => ({ products, suppliers: [], canReceive: true, canChangePrice: true });
  const prod = () => created(gaseosa).find((p) => p.content === '500 ml')!;

  it('reemplazar: el código interno 200… queda por el real, con precio se activa y la nota se limpia', () => {
    const p = prod();
    expect(p.barcode).toMatch(/^200/);
    const state = scanCode(initialRegisterState(), REAL, [p], []);
    expect(state.step).toBe('dictar');
    let s = associateProduct(state, p, 'replace', []);
    expect(s).toMatchObject({ step: 'revisar', editingId: p.id, codeChange: { mode: 'replace', from: p.barcode } });
    expect(s.form.note).toBe('De la plantilla: falta precio');
    s = { ...s, form: { ...s.form, price: '3.50' } };
    const plan = planSave(s, ctx([p]));
    expect(plan).toMatchObject({ kind: 'update', input: { barcode: REAL, active: true, priceCents: 350 } });
    if ('error' in plan || plan.kind !== 'update') throw new Error('plan');
    expect(plan.input.altBarcodes ?? []).toEqual([]);
    expect(plan.notices.join(' ')).toMatch(/código interno .* se cambió por 7751271000000/);
    expect(resolveProductSave({ products: [p], suppliers: [] }, plan.input)).not.toHaveProperty('error');
  });
  it('código adicional: el principal no cambia y el real queda en altBarcodes', () => {
    const p = prod();
    let s = associateProduct(scanCode(initialRegisterState(), REAL, [p], []), p, 'extra', []);
    s = { ...s, form: { ...s.form, price: '3.50' } };
    const plan = planSave(s, ctx([p]));
    if ('error' in plan || plan.kind !== 'update') throw new Error('plan');
    expect(plan.input).toMatchObject({ barcode: p.barcode, altBarcodes: [REAL] });
  });
  it('un producto con código real solo admite código adicional', () => {
    const real: Product = { ...prod(), barcode: '7750182000000' };
    expect(associateModes(real)).toEqual(['extra']);
    const input = { ...real };
    applyCodeChange(real, input, REAL, 'replace');
    expect(input).toMatchObject({ barcode: '7750182000000', altBarcodes: [REAL] });
  });
  it('sin precio no se activa; sin permiso de precios no deja cambiarlo', () => {
    const p = prod();
    const s = associateProduct(scanCode(initialRegisterState(), REAL, [p], []), p, 'replace', []);
    const plan = planSave({ ...s, form: { ...s.form, price: '0' } }, ctx([p]));
    if ('error' in plan || plan.kind !== 'update') throw new Error('plan');
    expect(plan.input.active).toBe(false);
    expect(planSave({ ...s, form: { ...s.form, price: '3.50' } }, { ...ctx([p]), canChangePrice: false })).toHaveProperty('error');
  });
  it('de punta a punta con LocalRepository: queda activo, con el código real y el escaneo ya lo encuentra', async () => {
    const repo = new LocalRepository(new MemoryStore());
    const [p] = await repo.importProducts(pantryProductInputs(gaseosa.slice(0, 1), await repo.listProducts()).inputs, 'Dueño');
    const products = await repo.listProducts();
    let s = associateProduct(scanCode(initialRegisterState(), REAL, products, []), products.find((x) => x.id === p.id)!, 'replace', []);
    s = { ...s, form: { ...s.form, price: '3.50' } };
    const plan = planSave(s, { products, suppliers: [], canReceive: false, canChangePrice: true });
    if ('error' in plan || plan.kind !== 'update') throw new Error('plan');
    await repo.saveProduct(plan.input, 'Dueño');
    const after = (await repo.listProducts()).find((x) => x.id === p.id)!;
    expect(after).toMatchObject({ barcode: REAL, active: true, priceCents: 350 });
    expect(after.note).toBeUndefined();
    expect(scanCode(initialRegisterState(), REAL, await repo.listProducts(), [])).toMatchObject({ step: 'revisar', editingId: p.id });
  });
});
