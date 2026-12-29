/** Bloque 154b: cada pantalla, reporte y venta usa `productLabel` (nombre + marca + contenido). */
import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore } from '../data/localRepository';
import { cartReducer } from './cart';
import { sellFromRef } from './bulk';
import { movementsToCsv } from './csv';
import { shelfLabel } from './labels';
import { priceListItem } from './priceList';
import { priceCard } from './priceCheck';
import { labelOrId, productLabel } from './productProfile';
import { quickButtons } from './quickKeys';
import { suggestedOrders } from './suppliers';
import type { Product, StockMovement } from './types';

const cola: Product = { id: 'c1', barcode: '7750001', name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml', priceCents: 250, unit: 'und', stock: 10, minStock: 12, active: true };
const viejo: Product = { id: 'c2', barcode: '7750002', name: 'Gaseosa Inca Kola 500 ml', brand: 'Inca Kola', content: '500 ml', priceCents: 250, unit: 'und', stock: 10, minStock: 12, active: true };
const queso: Product = { id: 'q1', barcode: '7750003', name: 'Queso', brand: 'Laive', priceCents: 2000, unit: 'kg', stock: 5, minStock: 0, active: true, bulk: { byWeight: true, byAmount: true, portions: [], stockControl: 'exact' } };
const FULL = 'Gaseosa Inca Kola 500 ml';

describe('nombre completo en todas partes (bloque 154b)', () => {
  it('el nombre completo no duplica marca ni contenido de un producto viejo', () => {
    expect(productLabel(cola)).toBe(FULL);
    expect(productLabel(viejo)).toBe(FULL);
    expect(labelOrId(undefined, 'x1')).toBe('x1');
  });

  it('la Caja: el carrito, el granel, las teclas rápidas y la tarjeta de precio llevan el nombre completo', () => {
    expect(cartReducer([], { type: 'scan', product: cola })[0].name).toBe(FULL);
    const sale = sellFromRef(queso, { form: 'weight', quantity: 0.5 });
    expect('error' in sale ? sale.error : sale.text).toContain('Queso Laive');
    expect(quickButtons([{ productId: 'c1' }], [cola])[0].text).toBe(FULL);
    expect(priceCard(cola, { day: '2026-12-18' }).name).toBe(FULL);
  });

  it('etiquetas, lista de precios, pedidos y kardex llevan el nombre completo', () => {
    expect(shelfLabel(cola).name).toBe(FULL);
    expect(priceListItem(cola).name).toBe(FULL);
    const orders = suggestedOrders([cola], [], []);
    expect(orders.flatMap((o) => o.lines).map((l) => l.name)).toContain(FULL);
    const mov: StockMovement = { id: 'm1', productId: 'c1', type: 'adjustment', quantity: 1, stockAfter: 11, user: 'Admin', createdAt: '2026-12-18T15:00:00Z' };
    expect(movementsToCsv([mov], [cola], [], '2026-12-18', '2026-12-18')).toContain(FULL);
  });

  it('contrato de la venta: la línea guarda el nombre completo que se vio al vender y no cambia después', async () => {
    let n = 0;
    const repo = new LocalRepository(new MemoryStore(), { allowNegativeStock: true, newId: () => `id${++n}` });
    const a = await repo.saveProduct({ barcode: '7750009', name: 'Gaseosa', brand: 'Inca Kola', content: '500 ml', priceCents: 250, unit: 'und', active: true }, 'Admin');
    const b = await repo.saveProduct({ barcode: '7750008', name: 'Gaseosa Inca Kola 500 ml', brand: 'Inca Kola', content: '500 ml', priceCents: 250, unit: 'und', active: true }, 'Admin');
    const sale = await repo.registerSale({
      cashier: 'Caja 1', customer: null,
      lines: [{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 }],
      payments: [{ method: 'efectivo', amountCents: 500 }],
    });
    expect(sale.lines.map((l) => l.name)).toEqual([FULL, FULL]);
    await repo.saveProduct({ ...a, brand: 'Coca-Cola' }, 'Admin');
    const [saved] = (await repo.listSales()).filter((s) => s.id === sale.id);
    expect(saved.lines[0].name).toBe(FULL);
  });
});
