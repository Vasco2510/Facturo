import { describe, expect, it } from 'vitest';
import { AdviceError, type AdviceProvider } from './aiBudget';
import { aiTidy, applyTidy, checkTidy, looksRaw, rulesProposal, tidyPlan, tidyPromptText, unglueBrands } from './catalogTidy';
import type { Product } from './types';

const CATS = ['Bebidas', 'Lácteos', 'Abarrotes', 'Galletas'];
let n = 0;
const prod = (name: string, extra: Partial<Product> = {}): Product => ({
  id: `p${++n}`, barcode: `77500000${n}`, name, priceCents: 250, stock: 5, minStock: 1, unit: 'und', active: true, ...extra,
} as Product);

const provider = (json: unknown): AdviceProvider => ({
  label: 'falsa', pricePerMTok: { input: 0, output: 0 },
  advise: async () => ({ json, inputTokens: 10, outputTokens: 10 }),
} as unknown as AdviceProvider);

describe('ordenar el catálogo (bloque 170)', () => {
  it('separa marcas pegadas y reconoce nombres importados', () => {
    expect(unglueBrands('GASEOSA INCAKOLA 500ML')).toBe('GASEOSA Inca Kola 500ML');
    expect(looksRaw({ name: 'ACEITE PRIMOR 1LT' })).toBe(true);
    expect(looksRaw({ name: 'Aceite Primor 1 L' })).toBe(false);
  });

  it('las reglas proponen nombre, marca, contenido y categoría', () => {
    const x = rulesProposal(prod('GASEOSA INCAKOLA 500ML'), CATS)!;
    expect(x.after).toMatchObject({ name: 'Gaseosa', brand: 'Inca Kola', category: 'Bebidas' });
    expect(x.after.content?.replace(/\s/g, '')).toBe('500ml');
    expect(x.changed).toEqual(['name', 'brand', 'content', 'category']);
    expect(x.source).toBe('reglas');
  });

  it('no pisa lo ya cargado y a un nombre escrito a mano solo le propone la categoría', () => {
    const own = rulesProposal(prod('LECHE GLORIA TARRO 400G', { brand: 'Gloria Azul', category: 'Abarrotes' }), CATS)!;
    expect(own.after.brand).toBe('Gloria Azul');
    expect(own.after.category).toBe('Abarrotes');
    const hand = rulesProposal(prod('Aceite Primor 1 L'), CATS)!;
    expect(hand.after).toEqual({ name: 'Aceite Primor 1 L', category: 'Abarrotes' });
    expect(hand.changed).toEqual(['category']);
    expect(rulesProposal(prod('Aceite Primor', { category: 'Abarrotes' }), CATS)).toBeNull();
  });

  it('el plan deja fuera inactivos y combos y marca duplicados', () => {
    const a = prod('GASEOSA INCAKOLA 500ML');
    const b = prod('Gaseosa', { brand: 'Inca Kola', content: '500 ml', category: 'Bebidas' });
    const off = prod('GALLETA SODA FIELD', { active: false });
    const combo = prod('COMBO DESAYUNO', { combo: [{ productId: a.id, quantity: 1 }] } as Partial<Product>);
    const plan = tidyPlan([a, b, off, combo], { categories: CATS });
    expect(plan.map((x) => x.productId)).toEqual([a.id]);
    expect(plan[0].duplicates).toEqual([b.id]);
  });

  it('a la IA solo van nombres y categorías', () => {
    const plan = tidyPlan([prod('ACEITE PRIMOR 1LT', { costCents: 900 })], { categories: CATS });
    const text = tidyPromptText(plan, CATS);
    expect(text).toContain('p1 | ACEITE PRIMOR 1LT');
    expect(text).toContain('Categorías: Bebidas');
    expect(text).not.toMatch(/250|900/);
  });

  it('valida la respuesta de la IA: cifras inventadas o categorías ajenas quedan con las reglas', () => {
    const plan = tidyPlan([prod('GASEOSA INCAKOLA 500ML'), prod('ACEITE PRIMOR 1LT')], { categories: CATS });
    const merged = checkTidy({ productos: [
      { id: 'p1', nombre: 'Gaseosa', marca: 'Inca Kola', contenido: '600 ml', categoria: 'Licores' },
      { id: 'p2', nombre: 'Aceite vegetal', marca: 'Primor', contenido: '1 L', categoria: 'abarrotes' },
      { id: 'p9', nombre: 'Inventado' },
    ] }, plan, CATS)!;
    expect(merged.map((x) => x.source)).toEqual(['ia', 'ia']);
    expect(merged[0].after.content?.replace(/\s/g, '')).toBe('500ml');
    expect(merged[0].after.category).toBe('Bebidas');
    expect(merged[1].after).toMatchObject({ name: 'Aceite vegetal', content: '1 L', category: 'Abarrotes' });
    expect(checkTidy({ nada: 1 }, plan, CATS)).toBeNull();
    expect(checkTidy({ productos: [{ id: 'zz' }] }, plan, CATS)).toBeNull();
  });

  it('flujo con la IA: mejora, y ante cualquier falla quedan las reglas con aviso', async () => {
    const products = [prod('ACEITE PRIMOR 1LT')];
    const plan = tidyPlan(products, { categories: CATS });
    const usage = { month: '2026-12', queries: 0, spentMicroUsd: 0 };
    const ctx = { categories: CATS, active: products, usage, budget: { monthlyCapUsd: 1, maxQueries: 2 } };
    const good = await aiTidy(plan, provider({ productos: [{ id: 'p1', nombre: 'Aceite vegetal', marca: 'Primor', contenido: '1 L', categoria: 'Abarrotes' }] }), ctx);
    expect(good.source).toBe('ia');
    expect(good.proposals[0].after.name).toBe('Aceite vegetal');
    expect(good.usage.queries).toBe(1);
    const bad = await aiTidy(plan, provider('hola'), ctx);
    expect(bad).toMatchObject({ source: 'reglas', proposals: plan });
    const off: AdviceProvider = { ...provider(null), advise: async () => { throw new AdviceError('sin_internet', 'x'); } } as AdviceProvider;
    const offline = await aiTidy(plan, off, ctx);
    expect(offline.source).toBe('reglas');
    expect(offline.notice).toMatch(/internet/);
    expect((await aiTidy(plan, null, ctx)).notice).toBeUndefined();
    const capped = await aiTidy(plan, provider({}), { ...ctx, usage: { ...usage, queries: 2 } });
    expect(capped).toMatchObject({ source: 'reglas', usage: { queries: 2 } });
    expect(capped.notice).toMatch(/tope de 2 consultas/);
  });

  it('aplicar deja el producto listo para guardar, sin tocar precio ni stock', () => {
    const p = prod('GASEOSA INCAKOLA 500ML');
    const x = rulesProposal(p, CATS)!;
    const next = applyTidy(p, x);
    expect(next).toMatchObject({ id: p.id, name: 'Gaseosa', brand: 'Inca Kola', category: 'Bebidas', priceCents: 250, stock: 5 });
  });
});
