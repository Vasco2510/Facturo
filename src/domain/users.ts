/**
 * Usuarios del equipo con PIN (bloque 106). Lógica pura: limpiar y revisar datos y armar los usuarios
 * a partir de lo que se guardaba antes (PIN de Admin y nombres de cajero de las ventas).
 *
 * El PIN se guarda como hash SHA-256 (ver pin.ts): sigue siendo una barrera local, no una seguridad
 * real; el control de verdad llega con Supabase (Auth + RLS).
 */
import { defaultPermissions, isPermissionId, ROLES, type PermissionId, type PermissionSubject, type Role } from './permissions';

export interface User extends PermissionSubject {
  id: string;
  name: string;
  role: Role;
  permissions: PermissionId[];
  /** Hash del PIN; null = todavía no tiene PIN y debe ponerlo al entrar. */
  pinHash: string | null;
  active: boolean;
  createdAt: string; // ISO
  /** Solo en la nube (bloque 176): el correo de la cuenta (lo ve quien gestiona el equipo y cada uno el suyo). */
  email?: string;
  /** Solo en la nube: invitación pendiente (la persona aún no creó su cuenta con ese correo). */
  invited?: boolean;
}

/** Lo que llega de la pantalla Equipo. Sin `permissions` se usan los del rol. */
export interface UserInput {
  id?: string;
  name: string;
  role: Role;
  permissions?: readonly PermissionId[];
  active?: boolean;
  /** Solo en la nube, al crear: el correo con que la persona creará su cuenta (invitación, bloque 176). */
  email?: string;
}

/** Id fijo del dueño que nace de la migración (o de una instalación nueva). */
export const MIGRATED_OWNER_ID = 'dueno';
export const MIGRATED_OWNER_NAME = 'Dueño';
export const MAX_USER_NAME = 40;

export function cleanUserName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

const nameKey = (name: string) => cleanUserName(name).toLocaleLowerCase('es-PE');

export function isPinHash(hash: unknown): hash is string {
  return typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash);
}

/** Problema con el nombre (vacío, largo o repetido en otro usuario), o null. */
export function userNameProblem(name: string, users: readonly User[], selfId?: string): string | null {
  const clean = cleanUserName(name);
  if (clean.length < 2) return 'El nombre debe tener al menos 2 letras';
  if (clean.length > MAX_USER_NAME) return `El nombre es muy largo (máx. ${MAX_USER_NAME} caracteres)`;
  const key = nameKey(clean);
  if (users.some((u) => u.id !== selfId && nameKey(u.name) === key)) return `Ya hay un usuario llamado «${clean}»`;
  return null;
}

/** Permisos limpios: sin repetidos. Los desconocidos se dejan para que la regla los rechace. */
export function cleanPermissions(perms: readonly string[]): PermissionId[] {
  return [...new Set(perms)] as PermissionId[];
}

/** Arma el usuario a guardar desde lo que llega, sobre el que ya existía (si existe). */
export function buildUser(input: UserInput, before: User | null, opts: { id: string; now: string }): User {
  if (!ROLES.includes(input.role)) throw new Error('Rol desconocido');
  const permissions = cleanPermissions(input.permissions ?? (before && before.role === input.role ? before.permissions : defaultPermissions(input.role)));
  return {
    id: before?.id ?? opts.id,
    name: cleanUserName(input.name),
    role: input.role,
    permissions,
    pinHash: before?.pinHash ?? null,
    active: input.active ?? before?.active ?? true,
    createdAt: before?.createdAt ?? opts.now,
  };
}

/** Texto de la bitácora para un cambio de usuario. */
export function userChangeText(before: User | null, after: User): string {
  if (!before) return `Creó el usuario ${after.name} (${roleWord(after.role)})`;
  const parts: string[] = [];
  if (before.name !== after.name) parts.push(`nombre ${before.name} → ${after.name}`);
  if (before.role !== after.role) parts.push(`rol ${roleWord(before.role)} → ${roleWord(after.role)}`);
  const added = after.permissions.filter((p) => !before.permissions.includes(p));
  const removed = before.permissions.filter((p) => !after.permissions.includes(p));
  if (added.length) parts.push(`dio ${added.join(', ')}`);
  if (removed.length) parts.push(`quitó ${removed.join(', ')}`);
  if (before.active !== after.active) parts.push(after.active ? 'lo reactivó' : 'lo desactivó');
  return parts.length ? `Cambió el usuario ${after.name}: ${parts.join('; ')}` : '';
}

function roleWord(role: Role): string {
  return role === 'owner' ? 'dueño' : role === 'admin' ? 'administrador' : 'vendedor';
}

function slug(name: string): string {
  const s = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return s || 'usuario';
}

/**
 * Migración (bloque 106): con lo que había antes de los usuarios arma la lista inicial.
 * - Un owner «Dueño» con el hash del PIN de Admin guardado (null si nunca se cambió el 0000: pone su PIN al entrar).
 * - Cada nombre de cajero usado en ventas pasa a vendedor sin PIN (lo pone al entrar), con los permisos del rol
 *   y con la fecha de su primera venta. Los nombres se comparan sin mayúsculas ni espacios de más.
 * Los ids son fijos (`dueno`, `vendedor-<nombre>`) para que dos equipos migrados den los mismos usuarios.
 */
export function usersFromLegacy(
  adminPinHash: string | null,
  sales: readonly { cashier?: unknown; createdAt?: unknown }[],
  now: string,
): User[] {
  const firstAt = sales.map((s) => s.createdAt).filter((x): x is string => typeof x === 'string').sort()[0];
  const owner: User = {
    id: MIGRATED_OWNER_ID,
    name: MIGRATED_OWNER_NAME,
    role: 'owner',
    permissions: defaultPermissions('owner'),
    pinHash: isPinHash(adminPinHash) ? adminPinHash : null,
    active: true,
    createdAt: firstAt && firstAt < now ? firstAt : now,
  };
  const users: User[] = [owner];
  const seen = new Map<string, User>([[nameKey(owner.name), owner]]);
  const ids = new Set([owner.id]);
  const ordered = [...sales].sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
  for (const s of ordered) {
    if (typeof s.cashier !== 'string') continue;
    const name = cleanUserName(s.cashier).slice(0, MAX_USER_NAME).trim();
    if (name.length < 2 || seen.has(nameKey(name))) continue;
    let id = `vendedor-${slug(name)}`;
    for (let i = 2; ids.has(id); i++) id = `vendedor-${slug(name)}-${i}`;
    const u: User = {
      id,
      name,
      role: 'vendedor',
      permissions: defaultPermissions('vendedor'),
      pinHash: null,
      active: true,
      createdAt: typeof s.createdAt === 'string' ? s.createdAt : now,
    };
    users.push(u);
    seen.set(nameKey(name), u);
    ids.add(id);
  }
  return users;
}

/** Deja un usuario guardado con la forma actual (datos dañados o a medias). Devuelve null si no se puede leer. */
export function normalizeUser(raw: unknown, now: string): User | null {
  if (!raw || typeof raw !== 'object') return null;
  const u = raw as Record<string, unknown>;
  if (typeof u.id !== 'string' || typeof u.name !== 'string' || !ROLES.includes(u.role as Role)) return null;
  const role = u.role as Role;
  const perms = Array.isArray(u.permissions) ? u.permissions.filter((p): p is PermissionId => typeof p === 'string' && isPermissionId(p)) : defaultPermissions(role);
  return {
    id: u.id,
    name: u.name,
    role,
    permissions: cleanPermissions(perms),
    pinHash: isPinHash(u.pinHash) ? u.pinHash : null,
    active: u.active !== false,
    createdAt: typeof u.createdAt === 'string' ? u.createdAt : now,
  };
}
