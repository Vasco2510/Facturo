import { describe, expect, it } from 'vitest';
import { LocalRepository, MemoryStore, SCHEMA_VERSION, migrateState } from './localRepository';
import { PosError } from './repository';
import { FINANCE_CLOUD_PENDING, SupabaseRepository } from './supabaseRepository';
import { FakeCloudDb } from './testing/fakeCloudDb';

/** Bloque 130: los registros financieros se guardan en el equipo, se corrigen guardando el antes y se anulan sin borrar. */
describe('registros financieros en el repositorio local', () => {
  const make = () => {
    let t = Date.parse('2026-12-10T15:00:00Z');
    let n = 0;
    return new LocalRepository(new MemoryStore(), { now: () => new Date((t += 60_000)), newId: () => `id-${++n}` });
  };

  it('crea, corrige, anula y deja todo en la bitácora', async () => {
    const repo = make();
    const e = await repo.saveFinanceEntry({ day: '2026-12-10', kind: 'egreso', category: 'alquiler', amountCents: 80_000, account: 'banco' }, 'Dueña');
    const c = await repo.saveFinanceEntry({ id: e.id, day: '2026-12-10', kind: 'egreso', category: 'alquiler', amountCents: 85_000, account: 'banco' }, 'Admin');
    expect(c.history?.[0].before.amountCents).toBe(80_000);
    const v = await repo.voidFinanceEntry({ id: e.id, reason: 'era de otro mes', user: 'Dueña' });
    expect(v.status).toBe('anulado');
    expect(await repo.listFinanceEntries()).toHaveLength(1);
    const notes = (await repo.listActivity()).filter((a) => a.kind === 'finanzas').map((a) => a.detail);
    expect(notes).toHaveLength(3);
    expect(notes.join(' | ')).toMatch(/Registró Egreso Alquiler del local/);
    expect(notes.join(' | ')).toMatch(/Anuló .*: era de otro mes/);
  });

  it('rechaza lo inválido y un automático corregido dos veces', async () => {
    const repo = make();
    await expect(repo.saveFinanceEntry({ day: '2026-12-10', kind: 'ingreso', category: 'alquiler', amountCents: 100, account: 'caja' }, 'D')).rejects.toBeInstanceOf(PosError);
    await expect(repo.voidFinanceEntry({ id: 'nada', reason: 'xxx', user: 'D' })).rejects.toThrow(/no encontrado/);
    const fix = { day: '2026-12-10', kind: 'ingreso' as const, category: 'ventas' as const, amountCents: 1_100, account: 'caja' as const, source: 'auto:ventas:2026-12-10:caja' };
    await repo.saveFinanceEntry(fix, 'D');
    await expect(repo.saveFinanceEntry(fix, 'D')).rejects.toThrow(/ya fue corregido/);
  });

  it('datos de la versión 23 pasan a la 24 con la lista vacía; los respaldos se unen por id', async () => {
    const m = migrateState({ version: 23, products: [], customers: [], sales: [], movements: [] });
    expect(m.version).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(24);
    expect(m.financeEntries).toEqual([]);
    const repo = make();
    const e = await repo.saveFinanceEntry({ day: '2026-12-10', kind: 'egreso', category: 'servicios', amountCents: 5_000, account: 'caja' }, 'D');
    const other = repo.exportState();
    repo.mergeState({ ...other, financeEntries: [e, { ...e, id: 'otro' }] }, 'D');
    expect((await repo.listFinanceEntries()).map((x) => x.id)).toEqual([e.id, 'otro']);
  });

  it('en la nube todavía no se guardan (bloque 137) y lo dice claro', async () => {
    const cloud = new SupabaseRepository(new FakeCloudDb());
    expect(await cloud.listFinanceEntries()).toEqual([]);
    await expect(cloud.saveFinanceEntry()).rejects.toThrow(FINANCE_CLOUD_PENDING);
  });
});
