import { describe, expect, it } from 'vitest';
import { expiringLots, retireExpiredInput } from '../domain/expiry';
import { LocalRepository, MemoryStore } from './localRepository';
import type { PosRepository } from './repository';
import { SupabaseRepository } from './supabaseRepository';
import { FakeCloudDb } from './testing/fakeCloudDb';

/** Recorrido real: recepción con fechas → venta → anulación → merma por vencido, en los dos backends. */
describe.each([
  { name: 'LocalRepository', make: (now: () => Date) => new LocalRepository(new MemoryStore(), { now }) as PosRepository },
  { name: 'SupabaseRepository (base falsa)', make: (now: () => Date) => new SupabaseRepository(new FakeCloudDb(), { now }) as PosRepository },
])('lotes desde el repositorio: $name', (h) => {
  it('la venta sale del lote que vence primero y retirar lo vencido lo deja en cero', async () => {
    let t = Date.parse('2026-12-01T15:00:00Z');
    const repo = h.make(() => new Date((t += 60_000)));
    const p = await repo.saveProduct({ barcode: 'L-161', name: 'Yogurt Lote', priceCents: 300, unit: 'und', active: true, stock: 0, costCents: 200 }, 'Dueña');
    await repo.registerReceipt({ lines: [{ productId: p.id, quantity: 5, expiresOn: '2026-12-20' }], user: 'Dueña' });
    await repo.registerReceipt({ lines: [{ productId: p.id, quantity: 5, expiresOn: '2026-12-10' }], user: 'Dueña' });
    const sale = await repo.registerSale({ cashier: 'Dueña', customer: null, lines: [{ productId: p.id, quantity: 3 }], payments: [{ method: 'efectivo', amountCents: 900, receivedCents: 900, changeCents: 0 }] });
    const read = async () => {
      const [products, moves] = await Promise.all([repo.listProducts(), repo.listMovements(undefined, 1_000_000)]);
      return expiringLots(products, [...moves].reverse(), '2026-12-12', 30).map((l) => [l.expiresOn, l.remainingQty, l.status]);
    };
    expect(await read()).toEqual([['2026-12-10', 2, 'vencido'], ['2026-12-20', 5, 'pronto']]);
    await repo.voidSale(sale.id, 'error', 'Dueña');
    expect(await read()).toEqual([['2026-12-10', 5, 'vencido'], ['2026-12-20', 5, 'pronto']]);
    const [products, moves] = await Promise.all([repo.listProducts(), repo.listMovements(undefined, 1_000_000)]);
    const expired = expiringLots(products, [...moves].reverse(), '2026-12-12', 30)[0];
    await repo.registerWaste(retireExpiredInput(expired, 'Dueña'));
    expect(await read()).toEqual([['2026-12-20', 5, 'pronto']]);
  });
});
