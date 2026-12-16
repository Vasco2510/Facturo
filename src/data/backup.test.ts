import { describe, expect, it } from 'vitest';
import { makeBackup, readBackup } from './backup';
import { LocalRepository, MemoryStore, SCHEMA_VERSION } from './localRepository';
import { SEED_PRODUCTS } from './seed';

describe('respaldo y restauración', () => {
  it('el archivo no lleva el PIN y al restaurar se conserva el del equipo', async () => {
    const r = new LocalRepository(new MemoryStore());
    await r.setAdminPinHash('b'.repeat(64));
    const file = makeBackup(r.exportState(), new Date('2026-12-16T10:00:00Z'));
    expect('adminPinHash' in file.state).toBe(false);
    const res = readBackup(JSON.stringify(file), 'c'.repeat(64));
    if ('error' in res) throw new Error(res.error);
    expect(res.state.adminPinHash).toBe('c'.repeat(64));
    expect(res.summary).toBe(`${SEED_PRODUCTS.length} productos, 0 ventas, 0 movimientos, respaldo del 2026-12-16`);
  });

  it('rechaza archivos que no son respaldos o están dañados', () => {
    const good = makeBackup(new LocalRepository(new MemoryStore()).exportState());
    expect(readBackup('hola', null)).toMatchObject({ error: expect.stringContaining('JSON') });
    expect(readBackup('{"app":"otra"}', null)).toMatchObject({ error: expect.stringContaining('no es un respaldo') });
    expect(readBackup(JSON.stringify({ ...good, state: { ...good.state, version: SCHEMA_VERSION + 1 } }), null)).toMatchObject({ error: expect.stringContaining('más nueva') });
    expect(readBackup(JSON.stringify({ ...good, state: { ...good.state, sales: 'x' } }), null)).toMatchObject({ error: expect.stringContaining('"sales"') });
    expect(readBackup(JSON.stringify({ ...good, state: { ...good.state, products: [{ id: 1 }] } }), null)).toMatchObject({ error: expect.stringContaining('producto dañado') });
  });

  it('migra un respaldo viejo y permite deshacer la restauración', async () => {
    const store = new MemoryStore();
    const r = new LocalRepository(store);
    const before = JSON.stringify(r.exportState());
    const old = { app: 'pos-app', kind: 'backup', exportedAt: 'x', state: { version: 1, products: [], customers: [], sales: [], movements: [], nextSaleNumber: 5 } };
    const res = readBackup(JSON.stringify(old), null);
    if ('error' in res) throw new Error(res.error);
    expect(res.state.version).toBe(SCHEMA_VERSION);
    expect(r.replaceState(res.state)).toBe(true);
    expect(await r.listProducts()).toEqual([]);
    expect(r.hasUndo()).toBe(true);
    expect(r.undoRestore()).toBe(true);
    // Vuelve todo como estaba, más una anotación en la bitácora de que se deshizo.
    const after = r.exportState();
    expect(after.activity.map((a) => a.detail)).toEqual(['Deshizo la última restauración']);
    expect(JSON.stringify({ ...after, activity: [] })).toBe(before);
    expect(r.hasUndo()).toBe(false);
  });
});
