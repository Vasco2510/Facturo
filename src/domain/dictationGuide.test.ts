import { describe, expect, it } from 'vitest';
import { dictationGuide, formPatchFromDraft, GUIDE_ITEMS, guideHint } from './dictationGuide';
import { parseProductDictation } from './productDictation';
import { formatPEN } from './money';

const ctx = { categories: ['Bebidas', 'Abarrotes'], suppliers: [{ id: 's1', name: 'Lindley' }], today: '2026-12-21' };
const parse = (t: string) => parseProductDictation(t, ctx);

describe('dictationGuide', () => {
  it('sin dictado: todo por decir, con lo obligatorio señalado', () => {
    const g = dictationGuide(null);
    expect(g.rows).toHaveLength(GUIDE_ITEMS.length);
    expect(g.done).toBe(0);
    expect(g.missing).toEqual(['qué es', 'precio de venta']);
    expect(guideHint(g)).toBe('Falta decir: qué es y precio de venta');
    for (const r of g.rows) expect(r.example).toMatch(/«/);
  });

  it('se marca en vivo lo que se entendió, con lo oído', () => {
    const g = dictationGuide(parse('gaseosa inca kola de 500 ml'));
    const row = (k: string) => g.rows.find((r) => r.key === k)!;
    expect(row('brand')).toMatchObject({ done: true, heard: 'Inca Kola' });
    expect(row('content')).toMatchObject({ done: true, heard: '500 ml' });
    expect(row('price').done).toBe(false);
    expect(guideHint(g)).toBe('Falta decir: precio de venta');
  });

  it('el ejemplo completo llena todo lo que se pide', () => {
    const g = dictationGuide(parse('gaseosa inca kola de 500 ml, me cuesta 2.80 y la vendo a 3.50, tengo 24, proveedor Lindley'), ['expiry']);
    expect(g.rows.map((r) => r.key)).not.toContain('expiry');
    expect(g.rows.filter((r) => !r.done).map((r) => r.key)).toEqual([]);
    expect(g.rows.find((r) => r.key === 'price')?.heard).toBe(formatPEN(350));
    expect(g.rows.find((r) => r.key === 'supplier')?.heard).toBe('Lindley');
    expect(guideHint(g)).toBeNull();
  });
});

describe('formPatchFromDraft', () => {
  it('trae solo lo dicho, en el formato del formulario', () => {
    const { patch, notes } = formPatchFromDraft(parse('gaseosa inca kola de 500 ml, me cuesta 2.80 y la vendo a 3.50, tengo 24, proveedor Lindley'));
    expect(patch).toMatchObject({ name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml', price: '3.50', cost: '2.80', stock: '24', supplierId: 's1' });
    expect(patch.unit).toBe('und'); // «500 ml» es envasado: por unidad, con certeza
    expect(formPatchFromDraft(parse('arroz costeño a 4')).patch.unit).toBeUndefined(); // no se dijo: queda la elegida
    expect(notes).toEqual([]);
    expect(formPatchFromDraft(parse('la vendo a 2'))).toEqual({ patch: { price: '2.00' }, notes: [] });
  });

  it('avisa lo que el formulario no guarda así: proveedor nuevo y vencimiento', () => {
    const { patch, notes } = formPatchFromDraft(parse('yogurt gloria de 1 litro a 6.50, proveedor Distribuidora Sur, vence el 15 de marzo'));
    expect(patch.supplierId).toBeUndefined();
    expect(notes.join(' ')).toMatch(/Distribuidora Sur.*todavía no existe/i);
    expect(notes.join(' ')).toMatch(/vencimiento se anota al recibir/);
  });

  it('a granel cambia la unidad a kg', () => {
    expect(formPatchFromDraft(parse('queso fresco por kilo a 22 soles')).patch.unit).toBe('kg');
  });
});
