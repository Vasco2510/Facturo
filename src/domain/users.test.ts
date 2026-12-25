import { describe, expect, it } from 'vitest';
import { defaultPermissions } from './permissions';
import { MIGRATED_OWNER_ID, buildUser, normalizeUser, userChangeText, userNameProblem, usersFromLegacy, type User } from './users';

const HASH = 'a'.repeat(64);
const NOW = '2026-12-16T19:00:00.000Z';

const user = (over: Partial<User>): User => ({ id: 'u1', name: 'Ana', role: 'vendedor', permissions: defaultPermissions('vendedor'), pinHash: null, active: true, createdAt: NOW, ...over });

describe('usersFromLegacy (migración)', () => {
  it('el PIN de Admin pasa a un dueño «Dueño» con el mismo hash', () => {
    const [owner, ...rest] = usersFromLegacy(HASH, [], NOW);
    expect(owner).toMatchObject({ id: MIGRATED_OWNER_ID, name: 'Dueño', role: 'owner', pinHash: HASH, active: true, createdAt: NOW });
    expect(rest).toEqual([]);
  });

  it('sin PIN cambiado (0000) el dueño queda sin PIN y lo pone al entrar', () => {
    expect(usersFromLegacy(null, [], NOW)[0].pinHash).toBeNull();
    expect(usersFromLegacy('no-es-hash', [], NOW)[0].pinHash).toBeNull();
  });

  it('cada cajero usado en ventas pasa a vendedor sin PIN, sin repetir', () => {
    const sales = [
      { cashier: 'Caja 1', createdAt: '2026-12-02T10:00:00.000Z' },
      { cashier: 'Lucía', createdAt: '2026-12-01T10:00:00.000Z' },
      { cashier: '  caja   1 ', createdAt: '2026-12-03T10:00:00.000Z' },
      { cashier: 'dueño', createdAt: '2026-12-04T10:00:00.000Z' },
      { cashier: '', createdAt: '2026-12-04T10:00:00.000Z' },
      { createdAt: '2026-12-04T10:00:00.000Z' },
    ];
    const users = usersFromLegacy(HASH, sales, NOW);
    expect(users.map((u) => [u.id, u.name, u.role, u.pinHash])).toEqual([
      ['dueno', 'Dueño', 'owner', HASH],
      ['vendedor-lucia', 'Lucía', 'vendedor', null],
      ['vendedor-caja-1', 'Caja 1', 'vendedor', null],
    ]);
    expect(users[1]).toMatchObject({ permissions: defaultPermissions('vendedor'), active: true, createdAt: '2026-12-01T10:00:00.000Z' });
    // El dueño nace con la fecha de la primera venta.
    expect(users[0].createdAt).toBe('2026-12-01T10:00:00.000Z');
  });

  it('ids distintos si dos nombres dan el mismo id', () => {
    const users = usersFromLegacy(null, [{ cashier: 'Caja-1' }, { cashier: 'Caja 1' }], NOW);
    expect(users.map((u) => u.id)).toEqual(['dueno', 'vendedor-caja-1', 'vendedor-caja-1-2']);
  });
});

describe('reglas de datos del usuario', () => {
  it('nombre: largo y sin repetir (sin importar mayúsculas)', () => {
    const users = [user({ id: 'u1', name: 'Ana' })];
    expect(userNameProblem(' A ', users)).toMatch(/al menos 2/);
    expect(userNameProblem('x'.repeat(41), users)).toMatch(/muy largo/);
    expect(userNameProblem('  ana ', users)).toMatch(/Ya hay/);
    expect(userNameProblem('ANA', users, 'u1')).toBeNull();
    expect(userNameProblem('Beto', users)).toBeNull();
  });

  it('buildUser usa los permisos del rol, conserva PIN y fecha, y al cambiar de rol toma los del rol nuevo', () => {
    const nuevo = buildUser({ name: '  Beto  Paz ', role: 'vendedor' }, null, { id: 'n1', now: NOW });
    expect(nuevo).toEqual({ id: 'n1', name: 'Beto Paz', role: 'vendedor', permissions: defaultPermissions('vendedor'), pinHash: null, active: true, createdAt: NOW });
    const before = user({ pinHash: HASH, permissions: ['vender'], createdAt: '2026-01-01T00:00:00.000Z' });
    const same = buildUser({ id: 'u1', name: 'Ana', role: 'vendedor' }, before, { id: 'x', now: NOW });
    expect(same).toMatchObject({ id: 'u1', permissions: ['vender'], pinHash: HASH, createdAt: '2026-01-01T00:00:00.000Z' });
    expect(buildUser({ id: 'u1', name: 'Ana', role: 'admin' }, before, { id: 'x', now: NOW }).permissions).toEqual(defaultPermissions('admin'));
    expect(buildUser({ name: 'Ana', role: 'vendedor', permissions: ['vender', 'vender'] }, null, { id: 'x', now: NOW }).permissions).toEqual(['vender']);
    expect(() => buildUser({ name: 'Ana', role: 'jefe' as never }, null, { id: 'x', now: NOW })).toThrow(/Rol/);
  });

  it('texto de la bitácora', () => {
    const a = user({});
    expect(userChangeText(null, a)).toBe('Creó el usuario Ana (vendedor)');
    expect(userChangeText(a, { ...a })).toBe('');
    expect(userChangeText(a, { ...a, name: 'Ana P', permissions: ['vender', 'consultar_precios', 'descuentos'] })).toBe('Cambió el usuario Ana P: nombre Ana → Ana P; dio descuentos; quitó ver_historial');
    expect(userChangeText(a, { ...a, active: false })).toMatch(/lo desactivó/);
  });

  it('normalizeUser repara datos guardados', () => {
    expect(normalizeUser({ id: 'x', name: 'Ana', role: 'vendedor', permissions: ['vender', 'inventado'], pinHash: 'malo' }, NOW)).toEqual({ id: 'x', name: 'Ana', role: 'vendedor', permissions: ['vender'], pinHash: null, active: true, createdAt: NOW });
    expect(normalizeUser({ id: 'x', name: 'Ana', role: 'jefe' }, NOW)).toBeNull();
    expect(normalizeUser(null, NOW)).toBeNull();
  });
});
