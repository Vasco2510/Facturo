/**
 * Autorizar un paso sensible (bloque 109): descuento, anulación, devolución o registrar un producto
 * desde la caja. Antes se pedía el PIN de Admin; ahora autoriza un usuario que tenga ese permiso
 * (elige usuario + su PIN) y queda guardado quién autorizó.
 *
 * Si quien está en la caja ya tiene el permiso, autoriza él mismo sin volver a escribir su PIN
 * (ya entró con él). Los PIN errados cuentan para el mismo bloqueo de 1 minuto que el ingreso.
 *
 * OJO: en el backend local el PIN es una barrera de este equipo. En la nube (bloque 176) lo revisa la base
 * (`authorize_action`, bcrypt y el mismo bloqueo) y deja un permiso de un solo uso para quien lo pidió; ver
 * `PosRepository.authorizeStep`.
 */
import type { KeyValueStore } from './cartStorage';
import { lockText, tryLogin } from './login';
import { can, permissionById, type PermissionId } from './permissions';
import type { User } from './users';

/** Pasos de la caja que piden autorización y el permiso que exige cada uno. */
export type AuthorizedAction = 'descuento' | 'anular' | 'devolver' | 'registrar_producto';

export const ACTION_PERMISSION: Record<AuthorizedAction, PermissionId> = {
  descuento: 'descuentos',
  anular: 'anular_devolver',
  devolver: 'anular_devolver',
  registrar_producto: 'productos',
};

/**
 * Quiénes pueden autorizar: usuarios activos con el permiso. Quien está en la caja va primero si puede;
 * luego el dueño, los administradores y el resto por nombre. Los que no tienen PIN aún no pueden
 * autorizar a otro (salvo que sean quien está en la caja).
 */
export function authorizerChoices(users: readonly User[], permission: PermissionId, current: User | null): User[] {
  const rank = (u: User) => (current && u.id === current.id ? -1 : u.role === 'owner' ? 0 : u.role === 'admin' ? 1 : 2);
  return users
    .filter((u) => can(u, permission) && (u.pinHash || (current && u.id === current.id)))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'es-PE'));
}

/** ¿Se muestra el botón? Solo si alguien (quien está en la caja u otro con PIN) puede autorizarlo. */
export function canBeAuthorized(users: readonly User[], permission: PermissionId, current: User | null): boolean {
  return authorizerChoices(users, permission, current).length > 0;
}

/** ¿Hace falta escribir un PIN? No, si autoriza quien está en la caja. */
export function needsPin(authorizer: User | null, current: User | null): boolean {
  return !(authorizer && current && authorizer.id === current.id);
}

export type AuthorizeResult = { ok: true; user: User } | { ok: false; error: string };

/**
 * Revisa la autorización. `users` debe venir recién leído (el PIN o los permisos pudieron cambiar).
 * El PIN se revisa con las mismas reglas y el mismo bloqueo que el ingreso (`tryLogin`).
 */
export async function authorize(input: {
  users: readonly User[];
  current: User | null;
  authorizerId: string;
  permission: PermissionId;
  pin: string;
  store: KeyValueStore;
  now: Date;
}): Promise<AuthorizeResult> {
  const { users, current, authorizerId, permission, pin, store, now } = input;
  const label = permissionById(permission).label.toLocaleLowerCase('es-PE');
  if (!authorizerId) return { ok: false, error: 'Elige quién autoriza' };
  const u = users.find((x) => x.id === authorizerId);
  if (!u || !u.active) return { ok: false, error: 'Ese usuario no existe o está desactivado' };
  if (!can(u, permission)) return { ok: false, error: `${u.name} no tiene permiso para ${label}` };
  if (!needsPin(u, current)) return { ok: true, user: u };
  if (!u.pinHash) return { ok: false, error: `${u.name} aún no tiene PIN: debe entrar una vez para crearlo` };
  const r = await tryLogin(u, pin, store, now);
  if (r.kind === 'ok') return { ok: true, user: u };
  if (r.kind === 'locked') return { ok: false, error: lockText(r.ms) };
  if (r.kind === 'wrong') return { ok: false, error: `PIN de ${u.name} incorrecto. Quedan ${r.left} intento${r.left === 1 ? '' : 's'}.` };
  return { ok: false, error: `${u.name} aún no tiene PIN: debe entrar una vez para crearlo` };
}

/**
 * Nombre que queda guardado como responsable: quien autorizó y, si no es quien estaba en la caja,
 * también quién lo pidió. Ej.: «Dueño (pidió Ana)».
 */
export function authorizedByText(authorizer: User, current: User | null): string {
  if (!current || current.id === authorizer.id) return authorizer.name;
  return `${authorizer.name} (pidió ${current.name})`;
}
