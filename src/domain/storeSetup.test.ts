import { describe, expect, it } from 'vitest';
import { PANTRY_TEMPLATE, pantryProductInputs } from './pantryTemplate';
import { activatedInput, needsRealCode, setupIssues, storeSetup } from './storeSetup';
import { LocalRepository, MemoryStore } from '../data/localRepository';
import type { Product } from './types';

const REAL = '7751271000000';
// Productos como los crea la plantilla: inactivos, sin precio, con código interno 200…
const created = (items: typeof PANTRY_TEMPLATE) => pantryProductInputs(items, []).inputs.map((p, i): Product => ({ ...p, id: `t${i}`, stock: 0, minStock: 0 }));
const gaseosa = created(PANTRY_TEMPLATE.filter((i) => i.name === 'Gaseosa' && i.brand === 'Inca Kola' && i.content === '500 ml'))[0];
const verdura = created(PANTRY_TEMPLATE.filter((i) => i.unit === 'kg').slice(0, 1))[0];
const propio: Product = { id: 'p1', barcode: '7750000000017', name: 'Galleta propia', priceCents: 100, costCents: 70, stock: 5, unit: 'und', active: true, minStock: 0 };

describe('qué le falta a cada producto', () => {
  it('uno recién creado de la plantilla: código, precio y costo', () => {
    expect(setupIssues(gaseosa)).toEqual(['sin_codigo', 'sin_precio', 'sin_costo']);
  });
  it('lo que se vende por kg no necesita código de barras', () => {
    expect(verdura.unit).toBe('kg');
    expect(needsRealCode(verdura)).toBe(false);
    expect(setupIssues(verdura)).toEqual(['sin_precio', 'sin_costo']);
  });
  it('con el código real (principal o adicional) ya no falta el código', () => {
    expect(needsRealCode({ ...gaseosa, barcode: REAL })).toBe(false);
    expect(needsRealCode({ ...gaseosa, altBarcodes: [REAL] })).toBe(false);
  });
  it('un producto propio con código interno a propósito no cuenta como «sin código»', () => {
    expect(needsRealCode({ ...propio, barcode: gaseosa.barcode })).toBe(false);
  });
  it('un producto completo no tiene pendientes; un combo no pide costo', () => {
    expect(setupIssues(propio)).toEqual([]);
    expect(setupIssues({ ...propio, costCents: undefined, combo: [{ productId: 'x', quantity: 2 }] })).toEqual([]);
  });
});

describe('avance del catálogo', () => {
  it('sin productos: 0 %, solo falta empezar por la plantilla', () => {
    const s = storeSetup([]);
    expect(s).toMatchObject({ total: 0, ready: 0, pct: 0, toActivate: [] });
    expect(s.steps.map((x) => x.done)).toEqual([false, false, false, false]);
    expect(s.steps[0].status).toBe('Todavía no tienes productos');
  });
  it('cuenta pendientes y listos, y solo propone activar los de la plantilla ya completos', () => {
    const listo = { ...gaseosa, id: 'a', barcode: REAL, priceCents: 350 };
    const desactivadoAPropósito = { ...propio, id: 'b', active: false };
    const s = storeSetup([gaseosa, verdura, listo, propio, desactivadoAPropósito]);
    expect(s.total).toBe(5);
    expect(s.ready).toBe(1);
    expect(s.pct).toBe(20);
    expect(s.fromTemplate).toBe(3);
    expect(s.pending.sin_codigo.map((p) => p.id)).toEqual([gaseosa.id]);
    expect(s.pending.sin_precio.map((p) => p.id).sort()).toEqual([gaseosa.id, verdura.id].sort());
    expect(s.toActivate.map((p) => p.id)).toEqual(['a']);
    expect(s.steps.find((x) => x.id === 'activar')!.status).toBe('1 listo para activar');
    expect(s.steps.find((x) => x.id === 'escanear')!.status).toBe('Faltan 1 código');
  });
  it('100 % solo cuando todo está listo para vender', () => {
    expect(storeSetup([propio]).pct).toBe(100);
    expect(storeSetup([propio, ...Array.from({ length: 199 }, (_, i) => ({ ...propio, id: `x${i}` })), { ...gaseosa }]).pct).toBe(99);
  });
  it('activar quita la nota de la plantilla y conserva una nota propia', () => {
    expect(activatedInput({ ...gaseosa, barcode: REAL, priceCents: 350 })).toMatchObject({ active: true, note: undefined });
    expect(activatedInput({ ...propio, active: false, note: 'Mía' })).toMatchObject({ active: true, note: 'Mía' });
  });
});

describe('de punta a punta con LocalRepository', () => {
  it('plantilla → código y precio → activar: queda vendible y el paso 4 termina', async () => {
    const repo = new LocalRepository(new MemoryStore());
    const items = PANTRY_TEMPLATE.filter((i) => i.name === 'Gaseosa' && i.brand === 'Inca Kola' && i.content === '500 ml');
    await repo.importProducts(pantryProductInputs(items, await repo.listProducts()).inputs, 'Dueño');
    let s = storeSetup(await repo.listProducts());
    expect(s.pending.sin_codigo).toHaveLength(1);
    const p = s.pending.sin_codigo[0];
    await repo.saveProduct({ ...p, barcode: REAL, priceCents: 350, costCents: 280 }, 'Dueño');
    s = storeSetup(await repo.listProducts());
    expect(s.toActivate).toHaveLength(1);
    for (const x of s.toActivate) await repo.saveProduct(activatedInput(x), 'Dueño');
    s = storeSetup(await repo.listProducts());
    // La base de prueba trae productos de ejemplo ya completos: con el de la plantilla activado, todo queda listo.
    expect(s).toMatchObject({ ready: s.total, pct: 100, toActivate: [] });
    expect(s.steps.every((x) => x.done)).toBe(true);
    const after = (await repo.listProducts()).find((x) => x.id === p.id)!;
    expect(after).toMatchObject({ active: true, barcode: REAL });
    expect(after.note).toBeUndefined();
  });
});
