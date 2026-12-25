/**
 * Pantalla Equipo (bloque 108): qué puede tocar cada quien. Lógica pura sobre las reglas de permissions.ts,
 * para que la pantalla muestre solo lo que se podrá guardar (el repositorio vuelve a revisar al guardar).
 *
 * - El dueño maneja a todos y puede dar cualquier rol.
 * - Quien tiene «gestionar el equipo» sin ser dueño solo maneja vendedores.
 * - Nadie da permisos que no tiene: esa casilla queda bloqueada, salvo que el usuario ya la tuviera
 *   (se puede quitar, pero luego no devolver).
 * - El dueño siempre tiene todos los permisos: sus casillas se ven marcadas y no se tocan.
 */
import { newPinProblem } from './pin';
import {
  ALL_PERMISSION_IDS,
  ROLES,
  can,
  deactivateProblem,
  defaultPermissions,
  effectivePermissions,
  permissionsByModule,
  userChangeProblem,
  type Permission,
  type PermissionId,
  type PermissionModule,
  type PermissionSubject,
  type Role,
} from './permissions';
import { userNameProblem, type User } from './users';

/** Lo que se edita en el formulario de Equipo. */
export interface TeamDraft {
  /** Sin id = usuario nuevo. */
  id?: string;
  name: string;
  role: Role;
  permissions: PermissionId[];
  active: boolean;
}

/** Id provisional para revisar las reglas de un usuario que aún no existe. */
const NEW_ID = '__nuevo__';

/** ¿Puede entrar a la pantalla Equipo y crear usuarios? */
export function canManageTeam(actor: PermissionSubject | null): boolean {
  return can(actor, 'gestionar_equipo');
}

/** ¿Puede editar (o desactivar) a este usuario? El dueño a todos; los demás con el permiso, solo a vendedores. */
export function canManageUser(actor: PermissionSubject | null, target: PermissionSubject): boolean {
  if (!actor || !canManageTeam(actor)) return false;
  return actor.role === 'owner' || target.role === 'vendedor';
}

/** Roles que puede elegir en el formulario. */
export function assignableRoles(actor: PermissionSubject | null): Role[] {
  if (!actor || !canManageTeam(actor)) return [];
  return actor.role === 'owner' ? [...ROLES] : ['vendedor'];
}

function hadBefore(before: PermissionSubject | null, p: PermissionId): boolean {
  return before != null && effectivePermissions(before).includes(p);
}

/** ¿Puede marcar este permiso? Si lo tiene él, o si el usuario ya lo tenía antes de editarlo. */
export function canGrant(actor: PermissionSubject, before: PermissionSubject | null, p: PermissionId): boolean {
  return can(actor, p) || hadBefore(before, p);
}

export interface PermissionBox {
  permission: Permission;
  checked: boolean;
  disabled: boolean;
  /** Aviso corto bajo la explicación (por qué está bloqueada o qué pasa si se quita), o null. */
  note: string | null;
}

/** Estado de una casilla en el formulario. */
export function permissionBox(
  actor: PermissionSubject,
  before: PermissionSubject | null,
  draft: Pick<TeamDraft, 'role' | 'permissions'>,
  permission: Permission,
): PermissionBox {
  const p = permission.id;
  if (draft.role === 'owner') {
    return { permission, checked: true, disabled: true, note: 'El dueño siempre tiene todos los permisos.' };
  }
  const checked = draft.permissions.includes(p);
  if (!can(actor, p)) {
    if (hadBefore(before, p)) {
      return { permission, checked, disabled: false, note: checked ? 'Tú no tienes este permiso: si lo quitas, no podrás devolverlo.' : null };
    }
    return { permission, checked, disabled: !checked, note: 'No puedes dar un permiso que tú no tienes.' };
  }
  return { permission, checked, disabled: false, note: null };
}

export interface PermissionGroup {
  module: PermissionModule;
  label: string;
  boxes: PermissionBox[];
  /** Cuántas casillas del módulo están marcadas. */
  checkedCount: number;
}

/** Casillas agrupadas por módulo, en el orden del catálogo. */
export function permissionGroups(
  actor: PermissionSubject,
  before: PermissionSubject | null,
  draft: Pick<TeamDraft, 'role' | 'permissions'>,
): PermissionGroup[] {
  return permissionsByModule().map((g) => {
    const boxes = g.permissions.map((p) => permissionBox(actor, before, draft, p));
    return { module: g.module, label: g.label, boxes, checkedCount: boxes.filter((b) => b.checked).length };
  });
}

/** Marca o desmarca un permiso; la lista queda en el orden del catálogo y sin repetidos. */
export function togglePermission(permissions: readonly PermissionId[], p: PermissionId, on: boolean): PermissionId[] {
  const set = new Set(permissions);
  if (on) set.add(p);
  else set.delete(p);
  return ALL_PERMISSION_IDS.filter((x) => set.has(x));
}

/**
 * «Volver a los permisos del rol»: los permisos con que nace el rol, sin los que el actor no puede dar
 * (esos vuelven en `skipped` para avisarlo).
 */
export function rolePermissionsFor(
  actor: PermissionSubject,
  before: PermissionSubject | null,
  role: Role,
): { permissions: PermissionId[]; skipped: PermissionId[] } {
  const defaults = defaultPermissions(role);
  if (role === 'owner') return { permissions: defaults, skipped: [] };
  return {
    permissions: defaults.filter((p) => canGrant(actor, before, p)),
    skipped: defaults.filter((p) => !canGrant(actor, before, p)),
  };
}

/** Al cambiar el rol en el formulario, los permisos pasan a los del rol nuevo. */
export function changeDraftRole(actor: PermissionSubject, before: PermissionSubject | null, draft: TeamDraft, role: Role): TeamDraft {
  return { ...draft, role, permissions: rolePermissionsFor(actor, before, role).permissions };
}

/** Formulario vacío para un usuario nuevo (vendedor por defecto). */
export function newDraft(actor: PermissionSubject): TeamDraft {
  return { name: '', role: 'vendedor', permissions: rolePermissionsFor(actor, null, 'vendedor').permissions, active: true };
}

export function draftFromUser(user: User): TeamDraft {
  return { id: user.id, name: user.name, role: user.role, permissions: effectivePermissions(user), active: user.active };
}

/**
 * Problema del formulario antes de guardar (nombre, PIN y reglas), o null.
 * El PIN es opcional: vacío = al crear, el usuario lo pone al entrar; al editar, no cambia.
 */
export function teamDraftProblem(
  actor: PermissionSubject,
  users: readonly User[],
  draft: TeamDraft,
  pin = '',
  pinConfirm = '',
): string | null {
  const before = draft.id ? users.find((u) => u.id === draft.id) ?? null : null;
  if (draft.id && !before) return 'No existe ese usuario';
  if (before && !canManageUser(actor, before)) return 'Solo el dueño puede cambiar administradores y dueños';
  const nameProblem = userNameProblem(draft.name, users, draft.id);
  if (nameProblem) return nameProblem;
  if (pin || pinConfirm) {
    const pinProblem = newPinProblem(pin, pinConfirm);
    if (pinProblem) return pinProblem;
    if (!draft.active) return 'No se puede poner PIN a un usuario desactivado';
  }
  const permissions = draft.role === 'owner' ? defaultPermissions('owner') : draft.permissions;
  return userChangeProblem(actor, users, { id: draft.id ?? NEW_ID, role: draft.role, permissions, active: draft.active });
}

/** ¿Muestra el botón «Desactivar»? Nunca a uno mismo (para no quedarse fuera). */
export function canDeactivate(actor: PermissionSubject, users: readonly PermissionSubject[], target: PermissionSubject): boolean {
  if (!target.active || target.id === actor.id) return false;
  return canManageUser(actor, target) && deactivateProblem(actor, users, target.id) == null;
}

export interface TeamRow {
  user: User;
  editable: boolean;
  /** Cuántos permisos tiene (el dueño, todos). */
  permissionCount: number;
}

const ROLE_ORDER: Record<Role, number> = { owner: 0, admin: 1, vendedor: 2 };

/** Lista de la pantalla: activos primero, luego por rol y nombre. */
export function teamRows(actor: PermissionSubject, users: readonly User[]): TeamRow[] {
  return [...users]
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
        a.name.localeCompare(b.name, 'es-PE'),
    )
    .map((user) => ({ user, editable: canManageUser(actor, user), permissionCount: effectivePermissions(user).length }));
}
