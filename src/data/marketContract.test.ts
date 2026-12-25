// Bloque 228: precios del mercado en los dos backends. Local: lo importado en el equipo; nube: la vista de la 0037.
import { describe, expect, it } from 'vitest';
import type { MarketPrice } from '../domain/marketPrices';
import { LocalRepository, MemoryStore } from './localRepository';
import { PosError } from './repository';
import { SupabaseRepository } from './supabaseRepository';
import { FakeCloudDb } from './testing/fakeCloudDb';

const mp = (store: MarketPrice['store'], priceCents: number, at: string): MarketPrice => ({
  store, barcode: '7750151008259', name: 'Yogurt Sbelt 946 g', priceCents, regularCents: priceCents + 70, offer: true,
  available: true, url: 'https://www.plazavea.com.pe/yogurt/p', at, match: 'codigo',
});

describe('LocalRepository: precios del mercado en el equipo', () => {
  it('importa, junta con lo anterior (la más reciente por tienda y código), descarta lo inválido y sobrevive a reabrir', async () => {
    const store = new MemoryStore();
    const repo = new LocalRepository(store);
    expect(await repo.listMarketPrices()).toEqual([]);
    expect(await repo.importMarketPrices([mp('plazavea', 580, '2026-12-20T15:00:00.000Z'), { ...mp('wong', 1, 'x'), at: 'ayer' }])).toBe(1);
    expect(await repo.importMarketPrices([mp('plazavea', 600, '2026-12-23T15:00:00.000Z'), mp('tottus', 570, '2026-12-23T15:00:00.000Z')])).toBe(2);
    const again = new LocalRepository(store);
    expect((await again.listMarketPrices()).map((p) => `${p.store}:${p.priceCents}`).sort()).toEqual(['plazavea:600', 'tottus:570']);
    // No va en el estado de la app (ni en los respaldos).
    expect(JSON.stringify(again.exportState())).not.toContain('Yogurt Sbelt');
  });
});

describe('SupabaseRepository: precios del mercado desde la vista', () => {
  it('lee market_prices_latest; sin la 0037 no hay precios (no es un error); importar se hace desde la PC', async () => {
    const db = new FakeCloudDb();
    db.tables.market_prices_latest = [
      { store: 'plazavea', barcode: '7750151008259', name: 'Yogurt Sbelt 946 g', price_cents: 600, regular_cents: 650, offer: true, available: true, url: 'https://www.plazavea.com.pe/yogurt/p', match: 'codigo', score: null, read_at: '2026-12-23T15:00:00+00:00' },
      { store: 'tottus', barcode: 'malo', name: 'X', price_cents: 1, regular_cents: 1, match: 'codigo', read_at: '2026-12-23T15:00:00+00:00' },
    ];
    const repo = new SupabaseRepository(db);
    expect(await repo.listMarketPrices()).toEqual([
      { store: 'plazavea', barcode: '7750151008259', name: 'Yogurt Sbelt 946 g', priceCents: 600, regularCents: 650, offer: true, available: true, url: 'https://www.plazavea.com.pe/yogurt/p', at: '2026-12-23T15:00:00.000Z', match: 'codigo' },
    ]);
    db.missing.add('market_prices_latest');
    expect(await repo.listMarketPrices()).toEqual([]);
    await expect(repo.importMarketPrices([])).rejects.toBeInstanceOf(PosError);
  });
});
