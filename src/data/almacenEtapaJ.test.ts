import { describe, expect, it } from 'vitest';
import { expiringLots } from '../domain/expiry';
import { buildPurchaseDraft, formFromDoc, updateLine } from '../domain/purchaseDraft';
import { LocalRepository, MemoryStore, SCHEMA_VERSION, migrateState } from './localRepository';
import type { PosRepository } from './repository';
import { SupabaseRepository } from './supabaseRepository';
import { FakeCloudDb } from './testing/fakeCloudDb';

const RUC = '20100070970';

/** Bloque 167: el vencimiento anotado en la línea del comprobante llega a la recepción y abre el lote con fecha. */
describe.each([
  { name: 'LocalRepository', make: (now: () => Date) => new LocalRepository(new MemoryStore(), { now }) as PosRepository },
  { name: 'SupabaseRepository (base falsa)', make: (now: () => Date) => new SupabaseRepository(new FakeCloudDb(), { now }) as PosRepository },
])('vencimiento en el comprobante: $name', (h) => {
  it('se guarda en el borrador, vuelve al formulario y al aplicar queda en el lote', async () => {
    let t = Date.parse('2026-12-15T15:00:00Z');
    const repo = h.make(() => new Date((t += 60_000)));
    const leche = await repo.saveProduct({ barcode: 'L-167', name: 'Leche Etapa J', priceCents: 450, unit: 'und', active: true, stock: 0, costCents: 300 }, 'Dueña');
    const arroz = await repo.saveProduct({ barcode: 'A-167', name: 'Arroz Etapa J', priceCents: 500, unit: 'und', active: true, stock: 0, costCents: 350 }, 'Dueña');
    const d = await repo.savePurchaseDraft({
      type: 'factura', supplierRuc: RUC, supplierName: 'Distribuidora SAC', number: 'F001-167', issuedOn: '2026-12-15',
      baseCents: 1000, igvCents: 180, totalCents: 1180, linesIncludeIgv: false,
      lines: [{ productId: leche.id, quantity: 2, unitCostCents: 300, expiresOn: '2026-12-25' }, { productId: arroz.id, quantity: 1, unitCostCents: 400 }],
    }, 'Dueña');
    expect(d.lines.map((l) => l.expiresOn)).toEqual(['2026-12-25', undefined]);

    // Ida y vuelta por el formulario: se cambia la fecha y se vuelve a guardar.
    const form = updateLine(formFromDoc(d, await repo.listProducts()), 0, { expiresOn: '2026-12-28' });
    const built = buildPurchaseDraft(form);
    if (!('input' in built)) throw new Error(built.error);
    const saved = await repo.savePurchaseDraft(built.input, 'Dueña');
    expect(saved.lines[0].expiresOn).toBe('2026-12-28');

    await repo.applyPurchaseDoc({ id: saved.id, user: 'Dueña' });
    const [products, moves] = await Promise.all([repo.listProducts(), repo.listMovements(undefined, 1_000_000)]);
    const lots = expiringLots(products, [...moves].reverse(), '2026-12-20', 30);
    expect(lots.map((l) => [l.name, l.expiresOn, l.remainingQty])).toEqual([[expect.stringContaining('Leche'), '2026-12-28', 2]]);
    expect(lots[0].document).toBe('Factura F001-167');
  });

  it('una fecha imposible no se guarda', async () => {
    const repo = h.make(() => new Date('2026-12-15T15:00:00Z'));
    const p = await repo.saveProduct({ barcode: 'X-167', name: 'Queso J', priceCents: 450, unit: 'und', active: true, stock: 0 }, 'Dueña');
    await expect(repo.savePurchaseDraft({ type: 'guia', lines: [{ productId: p.id, quantity: 1, unitCostCents: 0, expiresOn: '2026-02-30' }] }, 'Dueña')).rejects.toThrow('Fecha de vencimiento inválida');
  });
});

describe('migración de datos (versión 23): casillas del Almacén', () => {
  it('quien veía el Almacén recibe «ver el almacén» y quien registraba compras «armar pedidos»', () => {
    const m = migrateState({
      version: 22, products: [], customers: [], sales: [], movements: [],
      users: [
        { id: 'u1', name: 'Dueña', role: 'owner', permissions: [], pinHash: null, active: true, createdAt: '2026-12-01T00:00:00Z' },
        { id: 'u2', name: 'Compras', role: 'admin', permissions: ['vender', 'registrar_compras'], pinHash: null, active: true, createdAt: '2026-12-01T00:00:00Z' },
        { id: 'u3', name: 'Caja', role: 'vendedor', permissions: ['vender', 'consultar_precios'], pinHash: null, active: true, createdAt: '2026-12-01T00:00:00Z' },
      ],
    });
    expect(m.version).toBe(SCHEMA_VERSION);
    expect(m.users.map((u) => u.permissions)).toEqual([[], ['vender', 'registrar_compras', 'ver_almacen', 'armar_pedidos'], ['vender', 'consultar_precios']]);
  });

  it('con datos ya en la versión 23 no vuelve a marcar lo que el dueño desmarcó', () => {
    const m = migrateState({
      version: 23, products: [], customers: [], sales: [], movements: [],
      users: [{ id: 'u2', name: 'Compras', role: 'admin', permissions: ['registrar_compras'], pinHash: null, active: true, createdAt: '2026-12-01T00:00:00Z' }],
    });
    expect(m.users[0].permissions).toEqual(['registrar_compras']);
  });
});
