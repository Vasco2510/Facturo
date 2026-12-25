/** Contrato del precio sugerido (bloque 156): el mismo juego contra LocalRepository y SupabaseRepository (base falsa). */
import { describe, expect, it } from 'vitest';
import { DEFAULT_PRICING } from '../domain/suggestedPrice';
import { LocalRepository, MemoryStore, SCHEMA_VERSION, migrateState } from './localRepository';
import { PosError, type PosRepository, type ProductInput } from './repository';
import { SupabaseRepository } from './supabaseRepository';
import { FakeCloudDb } from './testing/fakeCloudDb';

const NOW = () => new Date('2026-12-18T15:00:00Z');
const harnesses: { name: string; make(): PosRepository }[] = [
  { name: 'LocalRepository', make: () => new LocalRepository(new MemoryStore(), { now: NOW }) },
  { name: 'SupabaseRepository (base falsa)', make: () => new SupabaseRepository(new FakeCloudDb(), { now: NOW }) },
];
const USER = 'Dueña';
const prod = (over: Partial<ProductInput>): ProductInput => ({ barcode: 'S-001', name: 'Arroz', priceCents: 0, unit: 'und', active: false, stock: 0, category: 'Abarrotes', ...over });
const input = { scope: { kind: 'all' as const }, only: 'ambos' as const, config: DEFAULT_PRICING, minMarginPct: null };

describe.each(harnesses)('Precio sugerido: $name', (h) => {
  it('pone precio a los inactivos con costo, los deja inactivos, y deja historial y bitácora', async () => {
    const repo = h.make();
    const [a, b] = await repo.importProducts([prod({ costCents: 300 }), prod({ barcode: 'S-002', name: 'Sal' })], USER);
    const plan = await repo.applySuggestedPrices(input, USER);
    expect(plan.apply.map((r) => [r.productId, r.newCents])).toEqual([[a.id, 390]]);
    expect(plan.noCost.map((n) => n.productId)).toEqual([b.id]);
    const list = await repo.listProducts();
    expect(list.find((p) => p.id === a.id)).toMatchObject({ priceCents: 390, active: false });
    expect(list.find((p) => p.id === b.id)?.priceCents).toBe(0);
    expect((await repo.listPriceChanges(a.id)).map((c) => [c.oldPriceCents, c.newPriceCents])).toEqual([[0, 390]]);
    expect((await repo.listActivity()).some((e) => /Precio sugerido desde el costo \(todos los productos/.test(e.detail))).toBe(true);
    await expect(repo.applySuggestedPrices(input, USER)).rejects.toBeInstanceOf(PosError);
  });

  it('guarda los márgenes por categoría y las terminaciones en la configuración', async () => {
    const repo = h.make();
    const s = await repo.getSettings();
    expect(s.pricing).toEqual(DEFAULT_PRICING);
    await repo.saveSettings({ ...s, pricing: { defaultPct: 30, byCategory: { bebidas: 45 }, endings: [0, 50] } }, USER);
    expect((await repo.getSettings()).pricing).toEqual({ defaultPct: 30, byCategory: { bebidas: 45 }, endings: [0, 50] });
  });
});

describe('migración a la versión 19', () => {
  it('los datos de antes reciben los márgenes por defecto', () => {
    const m = migrateState({ version: 18, products: [], customers: [], sales: [], movements: [], users: [], purchaseDocs: [], settings: { businessName: 'Tienda' } });
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(19);
    expect(m.version).toBe(SCHEMA_VERSION);
    expect(m.settings.pricing).toEqual(DEFAULT_PRICING);
  });
  it('conserva lo guardado y descarta lo inválido', () => {
    const m = migrateState({ version: 18, products: [], customers: [], sales: [], movements: [], users: [], purchaseDocs: [], settings: { pricing: { defaultPct: 40, byCategory: { Bebidas: 50, Mal: -1 }, endings: [0, 90, 200] } } });
    expect(m.settings.pricing).toEqual({ defaultPct: 40, byCategory: { bebidas: 50 }, endings: [0, 90] });
  });
});
