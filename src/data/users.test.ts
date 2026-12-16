import { describe, expect, it } from 'vitest';
import { hashPin } from '../domain/pin';
import { readBackup, makeBackup } from './backup';
import { LocalRepository, MemoryStore, SCHEMA_VERSION, migrateState } from './localRepository';

const make = () => {
  let n = 0;
  return new LocalRepository(new MemoryStore(), { newId: () => `id${++n}`, now: () => new Date('2026-12-16T19:00:00.000Z') });
};

describe('Usuarios con PIN (bloque 106)', () => {
  it('migra datos de la versión 12: PIN de Admin al dueño y cajeros de las ventas a vendedores sin PIN', async () => {
    const hash = await hashPin('4321');
    const v12 = {
      version: 12, products: [], customers: [], movements: [], nextSaleNumber: 3, adminPinHash: hash, priceChanges: [],
      sales: [
        { id: 's1', number: 1, cashier: 'Caja 1', createdAt: '2026-11-01T10:00:00.000Z', lines: [], payments: [] },
        { id: 's2', number: 2, cashier: 'Rosa', createdAt: '2026-11-02T10:00:00.000Z', lines: [], payments: [] },
      ],
    };
    const m = migrateState(v12, '2026-12-16T19:00:00.000Z');
    expect(m.version).toBe(SCHEMA_VERSION);
    expect(m.users.map((u) => [u.name, u.role, u.pinHash])).toEqual([['Dueño', 'owner', hash], ['Caja 1', 'vendedor', null], ['Rosa', 'vendedor', null]]);
    // Ya migrado no se vuelve a armar.
    expect(migrateState({ ...m, users: m.users.slice(0, 2) }).users).toHaveLength(2);
  });

  it('una instalación nueva nace con el dueño sin PIN', async () => {
    const r = make();
    expect(await r.listUsers()).toMatchObject([{ id: 'dueno', name: 'Dueño', role: 'owner', pinHash: null, active: true }]);
  });

  it('el dueño crea, edita y desactiva usuarios; todo queda en la bitácora', async () => {
    const r = make();
    const ana = await r.saveUser({ name: 'Ana', role: 'vendedor' }, 'dueno');
    expect(ana.permissions).toEqual(['vender', 'consultar_precios', 'ver_historial']);
    await r.saveUser({ id: ana.id, name: 'Ana', role: 'vendedor', permissions: [...ana.permissions, 'descuentos'] }, 'dueno');
    await r.setUserPin(ana.id, await hashPin('1111'), 'dueno');
    await r.deactivateUser(ana.id, 'dueno');
    const saved = (await r.listUsers()).find((u) => u.id === ana.id)!;
    expect(saved).toMatchObject({ active: false, pinHash: await hashPin('1111') });
    expect(saved.permissions).toContain('descuentos');
    const log = (await r.listActivity()).filter((e) => e.kind === 'equipo').map((e) => `${e.user}: ${e.detail}`);
    expect(log).toEqual(expect.arrayContaining([
      'Dueño: Creó el usuario Ana (vendedor)',
      'Dueño: Cambió el usuario Ana: dio descuentos',
      'Dueño: Puso el PIN de Ana',
      'Dueño: Desactivó el usuario Ana',
    ]));
    await expect(r.setUserPin(ana.id, await hashPin('2222'), 'dueno')).rejects.toThrow(/desactivado/);
  });

  it('aplica las reglas al guardar', async () => {
    const r = make();
    await expect(r.saveUser({ name: 'X', role: 'vendedor' }, 'nadie')).rejects.toThrow(/Usuario no válido/);
    const admin = await r.saveUser({ name: 'Admin', role: 'admin', permissions: ['gestionar_equipo', 'vender'] }, 'dueno');
    const vend = await r.saveUser({ name: 'Beto', role: 'vendedor' }, 'dueno');
    await expect(r.saveUser({ name: 'beto ', role: 'vendedor' }, 'dueno')).rejects.toThrow(/Ya hay/);
    // Un vendedor no gestiona el equipo.
    await expect(r.saveUser({ name: 'Caro', role: 'vendedor' }, vend.id)).rejects.toThrow(/gestionar el equipo/);
    // Un admin no crea admins ni toca al dueño.
    await expect(r.saveUser({ name: 'Otro', role: 'admin' }, admin.id)).rejects.toThrow(/Solo el dueño/);
    await expect(r.setUserPin('dueno', await hashPin('9999'), admin.id)).rejects.toThrow(/Solo el dueño/);
    // Ni da permisos que no tiene.
    await expect(r.saveUser({ name: 'Caro', role: 'vendedor', permissions: ['vender', 'ver_finanzas'] }, admin.id)).rejects.toThrow(/no tienes/);
    expect(await r.saveUser({ name: 'Caro', role: 'vendedor', permissions: ['vender'] }, admin.id)).toMatchObject({ name: 'Caro' });
    // Siempre queda un dueño activo.
    await expect(r.deactivateUser('dueno', 'dueno')).rejects.toThrow(/al menos un dueño/);
    await expect(r.saveUser({ id: 'dueno', name: 'Dueño', role: 'admin' }, 'dueno')).rejects.toThrow(/al menos un dueño/);
    await expect(r.saveUser({ id: 'zzz', name: 'Nadie', role: 'vendedor' }, 'dueno')).rejects.toThrow(/No existe/);
    // Cada uno puede poner su propio PIN.
    await r.setUserPin(vend.id, await hashPin('5555'), vend.id);
    await expect(r.setUserPin(vend.id, 'malo', vend.id)).rejects.toThrow(/inválido/);
    // Un desactivado ya no hace cambios.
    await r.deactivateUser(admin.id, 'dueno');
    await expect(r.saveUser({ name: 'Dani', role: 'vendedor' }, admin.id)).rejects.toThrow(/desactivado/);
  });

  it('el PIN de Admin y el del dueño migrado van juntos hasta el bloque 107', async () => {
    const r = make();
    const h = await hashPin('2468');
    await r.setAdminPinHash(h);
    expect((await r.listUsers())[0].pinHash).toBe(h);
    const h2 = await hashPin('1357');
    await r.setUserPin('dueno', h2, 'dueno');
    expect(await r.getAdminPinHash()).toBe(h2);
  });

  it('el respaldo no lleva los PIN y al restaurar se conservan los de este equipo', async () => {
    const r = make();
    const h = await hashPin('2468');
    await r.setAdminPinHash(h);
    await r.saveUser({ name: 'Ana', role: 'vendedor' }, 'dueno');
    const file = makeBackup(r.exportState());
    expect(file.state.users.every((u) => u.pinHash === null)).toBe(true);
    const res = readBackup(JSON.stringify(file), h, await r.listUsers());
    if ('error' in res) throw new Error(res.error);
    expect(res.state.users.map((u) => [u.name, u.pinHash])).toEqual([['Dueño', h], ['Ana', null]]);
  });
});
