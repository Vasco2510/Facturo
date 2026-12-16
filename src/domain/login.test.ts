import { describe, expect, it } from 'vitest';
import {
  ATTEMPTS_KEY,
  LOCK_MS,
  MAX_PIN_FAILURES,
  NO_ATTEMPTS,
  SESSION_KEY,
  attemptsLeft,
  canEnterAdmin,
  clearSession,
  lockRemainingMs,
  lockText,
  loginChoices,
  parseSession,
  readAttempts,
  readSession,
  registerFailure,
  sessionUser,
  tryLogin,
  writeAttempts,
  writeSession,
} from './login';
import { hashPin } from './pin';
import { defaultPermissions, type Role } from './permissions';
import type { User } from './users';

function memoryStore() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

function user(id: string, name: string, role: Role, extra: Partial<User> = {}): User {
  return { id, name, role, permissions: defaultPermissions(role), pinHash: null, active: true, createdAt: '2026-01-01T00:00:00Z', ...extra };
}

const t0 = new Date('2026-12-16T15:00:00Z');
const later = (ms: number) => new Date(t0.getTime() + ms);

describe('sesión de la pestaña', () => {
  it('se guarda, se lee y se borra («Cambiar de usuario»)', () => {
    const s = memoryStore();
    expect(readSession(s)).toBeNull();
    writeSession(s, { userId: 'dueno', at: t0.toISOString() });
    expect(s.data.has(SESSION_KEY)).toBe(true);
    expect(readSession(s)).toEqual({ userId: 'dueno', at: t0.toISOString() });
    clearSession(s);
    expect(readSession(s)).toBeNull();
  });

  it('un dato dañado no abre sesión', () => {
    expect(parseSession('{malo')).toBeNull();
    expect(parseSession(JSON.stringify({ v: 2, userId: 'x', at: 'y' }))).toBeNull();
    expect(parseSession(JSON.stringify({ v: 1, userId: 5, at: 'y' }))).toBeNull();
  });

  it('solo vale si el usuario existe y sigue activo', () => {
    const users = [user('dueno', 'Dueño', 'owner'), user('v1', 'Ana', 'vendedor', { active: false })];
    expect(sessionUser({ userId: 'dueno', at: '' }, users)?.name).toBe('Dueño');
    expect(sessionUser({ userId: 'v1', at: '' }, users)).toBeNull();
    expect(sessionUser({ userId: 'nadie', at: '' }, users)).toBeNull();
    expect(sessionUser(null, users)).toBeNull();
  });

  it('la pantalla de ingreso muestra solo activos, el dueño primero y luego por nombre', () => {
    const users = [user('v2', 'Zoila', 'vendedor'), user('v1', 'Ángel', 'vendedor'), user('x', 'Beto', 'vendedor', { active: false }), user('a', 'Mía', 'admin'), user('dueno', 'Dueño', 'owner')];
    expect(loginChoices(users).map((u) => u.name)).toEqual(['Dueño', 'Mía', 'Ángel', 'Zoila']);
  });
});

describe('bloqueo tras PIN errados', () => {
  it(`al ${MAX_PIN_FAILURES}.º error queda bloqueado 1 minuto`, () => {
    let a = NO_ATTEMPTS;
    for (let i = 1; i < MAX_PIN_FAILURES; i++) {
      a = registerFailure(a, t0);
      expect(lockRemainingMs(a, t0)).toBe(0);
      expect(attemptsLeft(a, t0)).toBe(MAX_PIN_FAILURES - i);
    }
    a = registerFailure(a, t0);
    expect(lockRemainingMs(a, t0)).toBe(LOCK_MS);
    expect(LOCK_MS).toBe(60_000);
    expect(attemptsLeft(a, t0)).toBe(0);
    expect(lockRemainingMs(a, later(59_000))).toBe(1_000);
    expect(lockRemainingMs(a, later(60_000))).toBe(0);
    expect(attemptsLeft(a, later(60_000))).toBe(MAX_PIN_FAILURES);
  });

  it('pasado el bloqueo la cuenta empieza de cero', () => {
    let a = NO_ATTEMPTS;
    for (let i = 0; i < MAX_PIN_FAILURES; i++) a = registerFailure(a, t0);
    a = registerFailure(a, later(61_000));
    expect(a).toEqual({ failures: 1, lockedUntil: null });
  });

  it('el texto dice cuántos segundos faltan', () => {
    expect(lockText(59_001)).toContain('60 segundos');
    expect(lockText(1)).toContain('1 segundo para');
  });

  it('los intentos se guardan por usuario y sobreviven a datos dañados', () => {
    const s = memoryStore();
    writeAttempts(s, 'a', { failures: 2, lockedUntil: null });
    writeAttempts(s, 'b', { failures: 0, lockedUntil: later(LOCK_MS).toISOString() });
    expect(readAttempts(s, 'a')).toEqual({ failures: 2, lockedUntil: null });
    expect(readAttempts(s, 'b').lockedUntil).toBe(later(LOCK_MS).toISOString());
    writeAttempts(s, 'a', NO_ATTEMPTS);
    expect(JSON.parse(s.data.get(ATTEMPTS_KEY)!).users.a).toBeUndefined();
    s.setItem(ATTEMPTS_KEY, '{dañado');
    expect(readAttempts(s, 'b')).toEqual(NO_ATTEMPTS);
    s.setItem(ATTEMPTS_KEY, JSON.stringify({ v: 1, users: { c: { failures: -3, lockedUntil: 'no es fecha' } } }));
    expect(readAttempts(s, 'c')).toEqual(NO_ATTEMPTS);
  });
});

describe('tryLogin', () => {
  it('sin PIN pide crearlo', async () => {
    const s = memoryStore();
    expect(await tryLogin(user('v1', 'Ana', 'vendedor'), '1234', s, t0)).toEqual({ kind: 'needs-pin' });
  });

  it('PIN correcto entra y borra los errores; errado descuenta intentos', async () => {
    const s = memoryStore();
    const u = user('v1', 'Ana', 'vendedor', { pinHash: await hashPin('4321') });
    expect(await tryLogin(u, '1111', s, t0)).toEqual({ kind: 'wrong', left: 4 });
    expect(await tryLogin(u, '12', s, t0)).toEqual({ kind: 'wrong', left: 3 });
    expect(await tryLogin(u, '4321', s, t0)).toEqual({ kind: 'ok' });
    expect(readAttempts(s, 'v1')).toEqual(NO_ATTEMPTS);
  });

  it('tras 5 errores se bloquea 1 minuto, ni el PIN correcto entra, y luego sí', async () => {
    const s = memoryStore();
    const u = user('v1', 'Ana', 'vendedor', { pinHash: await hashPin('4321') });
    const otro = user('v2', 'Beto', 'vendedor', { pinHash: await hashPin('5555') });
    for (let i = 0; i < 4; i++) expect((await tryLogin(u, '0000', s, t0)).kind).toBe('wrong');
    expect(await tryLogin(u, '0000', s, t0)).toEqual({ kind: 'locked', ms: LOCK_MS });
    expect(await tryLogin(u, '4321', s, later(30_000))).toEqual({ kind: 'locked', ms: 30_000 });
    // El bloqueo es solo de ese usuario.
    expect(await tryLogin(otro, '5555', s, later(30_000))).toEqual({ kind: 'ok' });
    expect(await tryLogin(u, '4321', s, later(LOCK_MS))).toEqual({ kind: 'ok' });
  });
});

describe('acceso a Admin', () => {
  it('dueño y administrador entran; un vendedor con permisos por defecto no', () => {
    expect(canEnterAdmin(user('o', 'Dueño', 'owner', { permissions: [] }))).toBe(true);
    expect(canEnterAdmin(user('a', 'Mía', 'admin'))).toBe(true);
    expect(canEnterAdmin(user('v', 'Ana', 'vendedor'))).toBe(false);
    expect(canEnterAdmin(user('v', 'Ana', 'vendedor', { permissions: ['vender', 'ver_reportes'] }))).toBe(true);
    expect(canEnterAdmin(null)).toBe(false);
  });
});
