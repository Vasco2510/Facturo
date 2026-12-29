import { describe, expect, it } from 'vitest';
import { ACTION_PERMISSION, authorize, authorizedByText, authorizerChoices, canBeAuthorized, needsPin } from './authorize';
import { LOCK_MS, MAX_PIN_FAILURES, readAttempts } from './login';
import { hashPin } from './pin';
import { defaultPermissions, type PermissionId, type Role } from './permissions';
import type { User } from './users';

function memoryStore() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
}

function user(id: string, name: string, role: Role, extra: Partial<User> = {}): User {
  return { id, name, role, permissions: defaultPermissions(role), pinHash: null, active: true, createdAt: '2026-01-01T00:00:00Z', ...extra };
}

const t0 = new Date('2026-12-16T15:00:00Z');

async function team() {
  const dueno = user('dueno', 'Dueño', 'owner', { pinHash: await hashPin('1111') });
  const mia = user('mia', 'Mía', 'admin', { pinHash: await hashPin('2222') });
  const ana = user('ana', 'Ana', 'vendedor', { pinHash: await hashPin('3333') });
  const luis = user('luis', 'Luis', 'vendedor', { pinHash: await hashPin('4444'), permissions: ['vender', 'descuentos'] as PermissionId[] });
  const sinPin = user('sinpin', 'Beto', 'admin');
  const baja = user('baja', 'Carla', 'admin', { pinHash: await hashPin('5555'), active: false });
  return { dueno, mia, ana, luis, sinPin, baja, users: [ana, luis, mia, dueno, sinPin, baja] };
}

describe('qué permiso pide cada paso', () => {
  it('descuento, anular, devolver y registrar producto', () => {
    expect(ACTION_PERMISSION).toEqual({ descuento: 'descuentos', anular: 'anular_devolver', devolver: 'anular_devolver', registrar_producto: 'productos' });
  });
});

describe('quién puede autorizar', () => {
  it('activos con el permiso y con PIN; quien está en la caja primero, luego dueño y administradores', async () => {
    const t = await team();
    expect(authorizerChoices(t.users, 'descuentos', t.ana).map((u) => u.id)).toEqual(['dueno', 'mia', 'luis']);
    expect(authorizerChoices(t.users, 'descuentos', t.luis).map((u) => u.id)).toEqual(['luis', 'dueno', 'mia']);
    expect(authorizerChoices(t.users, 'anular_devolver', t.ana).map((u) => u.id)).toEqual(['dueno', 'mia']);
  });

  it('sin nadie que pueda, el botón no se muestra', async () => {
    const t = await team();
    expect(canBeAuthorized([t.ana], 'anular_devolver', t.ana)).toBe(false);
    expect(canBeAuthorized([t.ana, t.mia], 'anular_devolver', t.ana)).toBe(true);
    expect(canBeAuthorized([t.ana, t.sinPin], 'anular_devolver', t.ana)).toBe(false);
  });

  it('quien está en la caja con el permiso no vuelve a escribir su PIN', async () => {
    const t = await team();
    expect(needsPin(t.mia, t.mia)).toBe(false);
    expect(needsPin(t.mia, t.ana)).toBe(true);
    expect(needsPin(null, t.ana)).toBe(true);
  });
});

describe('autorizar', () => {
  it('un vendedor pide y autoriza el dueño con su PIN; queda quién autorizó y quién pidió', async () => {
    const t = await team();
    const s = memoryStore();
    const r = await authorize({ users: t.users, current: t.ana, authorizerId: 'dueno', permission: 'anular_devolver', pin: '1111', store: s, now: t0 });
    expect(r).toEqual({ ok: true, user: t.dueno });
    expect(authorizedByText(t.dueno, t.ana)).toBe('Dueño (pidió Ana)');
    expect(authorizedByText(t.dueno, t.dueno)).toBe('Dueño');
    expect(authorizedByText(t.dueno, null)).toBe('Dueño');
  });

  it('un administrador en la caja autoriza sin PIN', async () => {
    const t = await team();
    const r = await authorize({ users: t.users, current: t.mia, authorizerId: 'mia', permission: 'descuentos', pin: '', store: memoryStore(), now: t0 });
    expect(r).toEqual({ ok: true, user: t.mia });
  });

  it('PIN errado: dice cuántos intentos quedan y cuenta para el bloqueo del ingreso', async () => {
    const t = await team();
    const s = memoryStore();
    const r = await authorize({ users: t.users, current: t.ana, authorizerId: 'mia', permission: 'descuentos', pin: '9999', store: s, now: t0 });
    expect(r).toEqual({ ok: false, error: `PIN de Mía incorrecto. Quedan ${MAX_PIN_FAILURES - 1} intentos.` });
    expect(readAttempts(s, 'mia').failures).toBe(1);
    for (let i = 1; i < MAX_PIN_FAILURES; i++) {
      await authorize({ users: t.users, current: t.ana, authorizerId: 'mia', permission: 'descuentos', pin: '9999', store: s, now: t0 });
    }
    const locked = await authorize({ users: t.users, current: t.ana, authorizerId: 'mia', permission: 'descuentos', pin: '2222', store: s, now: t0 });
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.error).toContain('Demasiados PIN errados');
    const after = await authorize({ users: t.users, current: t.ana, authorizerId: 'mia', permission: 'descuentos', pin: '2222', store: s, now: new Date(t0.getTime() + LOCK_MS) });
    expect(after.ok).toBe(true);
  });

  it('no autoriza quien no tiene el permiso, aunque su PIN sea correcto', async () => {
    const t = await team();
    const r = await authorize({ users: t.users, current: t.ana, authorizerId: 'luis', permission: 'anular_devolver', pin: '4444', store: memoryStore(), now: t0 });
    expect(r).toEqual({ ok: false, error: 'Luis no tiene permiso para anular y devolver' });
    // Un vendedor sin el permiso tampoco se autoriza a sí mismo.
    const self = await authorize({ users: t.users, current: t.ana, authorizerId: 'ana', permission: 'descuentos', pin: '3333', store: memoryStore(), now: t0 });
    expect(self).toEqual({ ok: false, error: 'Ana no tiene permiso para dar descuentos' });
  });

  it('desactivados, sin PIN, desconocidos o sin elegir: no', async () => {
    const t = await team();
    const base = { users: t.users, current: t.ana, permission: 'descuentos' as const, pin: '5555', store: memoryStore(), now: t0 };
    expect(await authorize({ ...base, authorizerId: 'baja' })).toEqual({ ok: false, error: 'Ese usuario no existe o está desactivado' });
    expect(await authorize({ ...base, authorizerId: 'nadie' })).toEqual({ ok: false, error: 'Ese usuario no existe o está desactivado' });
    expect(await authorize({ ...base, authorizerId: '' })).toEqual({ ok: false, error: 'Elige quién autoriza' });
    expect(await authorize({ ...base, authorizerId: 'sinpin' })).toEqual({ ok: false, error: 'Beto aún no tiene PIN: debe entrar una vez para crearlo' });
  });

  it('el dueño siempre puede autorizar, aunque su lista de permisos esté vacía', async () => {
    const t = await team();
    const dueno = { ...t.dueno, permissions: [] };
    const r = await authorize({ users: [t.ana, dueno], current: t.ana, authorizerId: 'dueno', permission: 'productos', pin: '1111', store: memoryStore(), now: t0 });
    expect(r.ok).toBe(true);
  });
});
