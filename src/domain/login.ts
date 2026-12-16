/**
 * Entrar con usuario y PIN (bloque 107). Lógica pura: sesión de la pestaña, bloqueo tras PIN errados
 * y verificación del PIN de un usuario.
 *
 * OJO: el PIN sigue siendo una barrera local (hash SHA-256 en este equipo, ver pin.ts). El control real
 * de usuarios llega con Supabase (Auth + RLS).
 */
import type { KeyValueStore } from './cartStorage';
import { hashPin, isValidPinFormat } from './pin';
import { can, type PermissionId } from './permissions';
import type { User } from './users';

/** Sesión de la pestaña: se guarda en `sessionStorage` y se pierde al cerrar la pestaña. */
export const SESSION_KEY = 'pos-app/session';
/** Intentos fallidos por usuario: en `localStorage` para que recargar la página no salte el bloqueo. */
export const ATTEMPTS_KEY = 'pos-app/login-attempts';

export const MAX_PIN_FAILURES = 5;
export const LOCK_MS = 60_000;

export interface Session {
  userId: string;
  /** ISO: cuándo entró. */
  at: string;
}

export function serializeSession(session: Session): string {
  return JSON.stringify({ v: 1, userId: session.userId, at: session.at });
}

export function parseSession(raw: string | null): Session | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Record<string, unknown>;
    if (d?.v !== 1 || typeof d.userId !== 'string' || typeof d.at !== 'string') return null;
    return { userId: d.userId, at: d.at };
  } catch {
    return null;
  }
}

export function readSession(store: KeyValueStore): Session | null {
  return parseSession(store.getItem(SESSION_KEY));
}

export function writeSession(store: KeyValueStore, session: Session): void {
  store.setItem(SESSION_KEY, serializeSession(session));
}

export function clearSession(store: KeyValueStore): void {
  store.removeItem(SESSION_KEY);
}

/** Usuario de la sesión, si existe y sigue activo (si lo desactivaron, hay que volver a entrar). */
export function sessionUser(session: Session | null, users: readonly User[]): User | null {
  if (!session) return null;
  const u = users.find((x) => x.id === session.userId);
  return u && u.active ? u : null;
}

/** Usuarios que aparecen en la pantalla de ingreso: activos, el dueño primero y luego por nombre. */
export function loginChoices(users: readonly User[]): User[] {
  const rank = (u: User) => (u.role === 'owner' ? 0 : u.role === 'admin' ? 1 : 2);
  return users.filter((u) => u.active).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'es-PE'));
}

// ---- Bloqueo tras PIN errados ----

export interface Attempts {
  failures: number;
  /** ISO hasta cuándo está bloqueado, o null. */
  lockedUntil: string | null;
}

export const NO_ATTEMPTS: Attempts = { failures: 0, lockedUntil: null };

/** Milisegundos que faltan de bloqueo (0 = puede intentar). */
export function lockRemainingMs(a: Attempts, now: Date): number {
  if (!a.lockedUntil) return 0;
  const ms = Date.parse(a.lockedUntil) - now.getTime();
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

/** Un PIN errado más: al quinto queda bloqueado 1 minuto y la cuenta vuelve a empezar. */
export function registerFailure(a: Attempts, now: Date): Attempts {
  // Un bloqueo que ya pasó no cuenta: se empieza de cero.
  const base = a.lockedUntil && lockRemainingMs(a, now) === 0 ? NO_ATTEMPTS : a;
  const failures = base.failures + 1;
  if (failures >= MAX_PIN_FAILURES) return { failures: 0, lockedUntil: new Date(now.getTime() + LOCK_MS).toISOString() };
  return { failures, lockedUntil: base.lockedUntil };
}

/** Intentos que quedan antes del bloqueo. */
export function attemptsLeft(a: Attempts, now: Date): number {
  if (lockRemainingMs(a, now) > 0) return 0;
  return MAX_PIN_FAILURES - (a.lockedUntil ? 0 : a.failures); // tras un bloqueo ya vencido se empieza de cero
}

export function lockText(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `Demasiados PIN errados. Espera ${s} segundo${s === 1 ? '' : 's'} para volver a intentar.`;
}

function parseAttempts(raw: string | null): Record<string, Attempts> {
  if (!raw) return {};
  try {
    const d = JSON.parse(raw) as { v?: unknown; users?: unknown };
    if (d?.v !== 1 || !d.users || typeof d.users !== 'object') return {};
    const out: Record<string, Attempts> = {};
    for (const [id, x] of Object.entries(d.users as Record<string, unknown>)) {
      const a = x as Record<string, unknown>;
      if (!a || typeof a !== 'object') continue;
      const failures = Number.isInteger(a.failures) && (a.failures as number) >= 0 ? (a.failures as number) : 0;
      const lockedUntil = typeof a.lockedUntil === 'string' && Number.isFinite(Date.parse(a.lockedUntil)) ? a.lockedUntil : null;
      out[id] = { failures, lockedUntil };
    }
    return out;
  } catch {
    return {};
  }
}

export function readAttempts(store: KeyValueStore, userId: string): Attempts {
  return parseAttempts(store.getItem(ATTEMPTS_KEY))[userId] ?? NO_ATTEMPTS;
}

export function writeAttempts(store: KeyValueStore, userId: string, a: Attempts): void {
  const all = parseAttempts(store.getItem(ATTEMPTS_KEY));
  if (a.failures === 0 && !a.lockedUntil) delete all[userId];
  else all[userId] = a;
  store.setItem(ATTEMPTS_KEY, JSON.stringify({ v: 1, users: all }));
}

// ---- Verificar el PIN ----

export type LoginResult =
  | { kind: 'ok' }
  /** El usuario aún no tiene PIN: debe crearlo antes de entrar. */
  | { kind: 'needs-pin' }
  | { kind: 'wrong'; left: number }
  | { kind: 'locked'; ms: number };

/**
 * Revisa el PIN de un usuario y actualiza sus intentos en `store`.
 * Mientras está bloqueado ni siquiera se mira el PIN (tampoco el correcto).
 */
export async function tryLogin(user: User, pin: string, store: KeyValueStore, now: Date): Promise<LoginResult> {
  if (!user.pinHash) return { kind: 'needs-pin' };
  const before = readAttempts(store, user.id);
  const locked = lockRemainingMs(before, now);
  if (locked > 0) return { kind: 'locked', ms: locked };
  if (isValidPinFormat(pin) && (await hashPin(pin)) === user.pinHash) {
    writeAttempts(store, user.id, NO_ATTEMPTS);
    return { kind: 'ok' };
  }
  const after = registerFailure(before, now);
  writeAttempts(store, user.id, after);
  const ms = lockRemainingMs(after, now);
  return ms > 0 ? { kind: 'locked', ms } : { kind: 'wrong', left: attemptsLeft(after, now) };
}

/** Permisos que abren la sección Admin (hasta que el bloque 110 reparta Admin por módulos). */
const ADMIN_PERMISSIONS: readonly PermissionId[] = [
  'productos',
  'cambiar_precios',
  'ajustar_stock',
  'importar_lote',
  'registrar_compras',
  'ver_finanzas',
  'registrar_finanzas',
  'ver_reportes',
  'configuracion',
  'respaldo',
  'gestionar_equipo',
];

/** ¿Ve el botón Admin? Reemplaza la puerta con el PIN de Admin. */
export function canEnterAdmin(user: User | null): boolean {
  return ADMIN_PERMISSIONS.some((p) => can(user, p));
}
