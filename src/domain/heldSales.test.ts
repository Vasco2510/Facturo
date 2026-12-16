import { describe, expect, it } from 'vitest';
import { HELD_KEY, MAX_HELD, heldItems, heldSubtotal, holdSale, loadHeld, parseHeld, saveHeld, takeHeld } from './heldSales';
import type { CartLine } from './types';

const line = (id: string, qty = 1, price = 350): CartLine => ({ productId: id, barcode: '775' + id, name: 'Prod ' + id, unitPriceCents: price, quantity: qty, stock: 10 });

function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

describe('ventas en espera', () => {
  it('pone en espera, guarda, lee y retoma', () => {
    const store = mem();
    const r1 = holdSale([], [line('a', 2), line('b')], { note: '  fue por pan ', cashier: 'Caja 1', now: new Date('2026-12-16T15:00:00Z'), id: 'h1' });
    if ('error' in r1) throw new Error(r1.error);
    const r2 = holdSale(r1.held, [line('c', 1, 1000)], { cashier: 'Caja 1', saleDiscount: { kind: 'percent', value: 5, reason: 'cliente frecuente' }, id: 'h2' });
    if ('error' in r2) throw new Error(r2.error);
    expect(r2.held.map((h) => h.id)).toEqual(['h2', 'h1']); // la más nueva primero
    saveHeld(store, r2.held);
    const back = loadHeld(store);
    expect(back).toHaveLength(2);
    expect(back[1].note).toBe('fue por pan');
    expect(back[0].saleDiscount?.reason).toBe('cliente frecuente');
    expect(heldSubtotal(back[1])).toBe(1050);
    expect(heldItems(back[1])).toBe(3);
    const t = takeHeld(back, 'h1');
    expect(t.item?.lines.map((l) => l.productId)).toEqual(['a', 'b']);
    expect(t.held.map((h) => h.id)).toEqual(['h2']);
    saveHeld(store, t.held);
    expect(loadHeld(store)).toHaveLength(1);
  });

  it('descartar la última borra la clave', () => {
    const store = mem();
    const r = holdSale([], [line('a')], { cashier: 'c', id: 'x' });
    if ('error' in r) throw new Error(r.error);
    saveHeld(store, r.held);
    saveHeld(store, takeHeld(r.held, 'x').held);
    expect(store.m.has(HELD_KEY)).toBe(false);
  });

  it('no guarda un carrito vacío ni más del máximo', () => {
    expect(holdSale([], [], { cashier: 'c' })).toHaveProperty('error');
    let held = [] as ReturnType<typeof parseHeld>;
    for (let i = 0; i < MAX_HELD; i++) {
      const r = holdSale(held, [line('a')], { cashier: 'c', id: 'h' + i });
      if ('error' in r) throw new Error(r.error);
      held = r.held;
    }
    const r = holdSale(held, [line('a')], { cashier: 'c' });
    expect('error' in r && r.error).toMatch(/Ya hay 10/);
  });

  it('la copia en espera no cambia si después se cambia el carrito', () => {
    const lines = [line('a', 1)];
    const r = holdSale([], lines, { cashier: 'c', id: 'z' });
    if ('error' in r) throw new Error(r.error);
    lines[0].quantity = 9;
    expect(r.item.lines[0].quantity).toBe(1);
  });

  it('ignora datos dañados', () => {
    expect(parseHeld('no json')).toEqual([]);
    expect(parseHeld(JSON.stringify({ v: 2, held: [] }))).toEqual([]);
    const raw = JSON.stringify({
      v: 1,
      held: [
        { id: 'ok', at: '2026-12-16T15:00:00Z', cashier: 'c', note: 'x'.repeat(200), lines: [line('a')] },
        { id: 'sin-lineas', at: '2026-12-16T15:00:00Z', lines: [] },
        { id: 'fecha-mala', at: 'ayer', lines: [line('a')] },
        { at: '2026-12-16T15:00:00Z', lines: [line('a')] },
        { id: 'desc-malo', at: '2026-12-16T15:00:00Z', lines: [line('b')], saleDiscount: { kind: 'x' } },
      ],
    });
    const out = parseHeld(raw);
    expect(out.map((h) => h.id)).toEqual(['ok', 'desc-malo']);
    expect(out[0].note).toHaveLength(60);
    expect(out[1].saleDiscount).toBeUndefined();
  });
});
