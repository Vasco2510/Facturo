/**
 * Roles y permisos de Facturo (ver docs/ROADMAP.md, «Roles y permisos»).
 *
 * Lógica pura: no guarda nada. Los usuarios llegan en el bloque 106 y la pantalla Equipo en el 108.
 * Mientras no haya Supabase esto es una barrera para el uso diario, no una seguridad real; con
 * Supabase (Auth + RLS) las mismas reglas se aplicarán en la base.
 */

export type Role = 'owner' | 'admin' | 'vendedor';

export const ROLES: readonly Role[] = ['owner', 'admin', 'vendedor'];

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Dueño',
  admin: 'Administrador',
  vendedor: 'Vendedor',
};

export type PermissionModule = 'caja' | 'vitrina' | 'almacen' | 'cuentas' | 'finanzas' | 'reportes' | 'negocio' | 'equipo';

export const MODULE_LABELS: Record<PermissionModule, string> = {
  caja: 'Caja',
  vitrina: 'Vitrina',
  almacen: 'Almacén',
  cuentas: 'Cuentas',
  finanzas: 'Finanzas',
  reportes: 'Reportes',
  negocio: 'Negocio',
  equipo: 'Equipo',
};

export type PermissionId =
  | 'vender'
  | 'consultar_precios'
  | 'ver_historial'
  | 'anular_devolver'
  | 'descuentos'
  | 'productos'
  | 'cambiar_precios'
  | 'ajustar_stock'
  | 'importar_lote'
  | 'registrar_compras'
  | 'ver_movimiento_dia'
  | 'ver_finanzas'
  | 'registrar_finanzas'
  | 'ver_reportes'
  | 'configuracion'
  | 'respaldo'
  | 'gestionar_equipo'
  | 'ver_almacen'
  | 'armar_pedidos';

export interface Permission {
  id: PermissionId;
  module: PermissionModule;
  /** Texto de la casilla. */
  label: string;
  /** Explicación corta que se muestra debajo de la casilla. */
  help: string;
}

/** Catálogo en el orden en que se muestran las casillas. */
export const PERMISSIONS: readonly Permission[] = [
  { id: 'vender', module: 'caja', label: 'Vender', help: 'Escanear productos, cobrar e imprimir el ticket.' },
  { id: 'consultar_precios', module: 'caja', label: 'Consultar precios', help: 'Buscar o escanear un producto para ver su precio y stock sin vender.' },
  { id: 'ver_historial', module: 'caja', label: 'Ver historial de ventas', help: 'Ver las ventas hechas y volver a imprimir tickets.' },
  { id: 'anular_devolver', module: 'caja', label: 'Anular y devolver', help: 'Anular una venta o registrar la devolución de productos; el stock se corrige solo.' },
  { id: 'descuentos', module: 'caja', label: 'Dar descuentos', help: 'Bajar el precio de una línea o de toda la venta al cobrar.' },
  { id: 'productos', module: 'vitrina', label: 'Ver y editar productos', help: 'Crear, editar y desactivar productos, con sus fotos, categorías y códigos.' },
  { id: 'cambiar_precios', module: 'vitrina', label: 'Cambiar precios', help: 'Cambiar el precio de venta; cada cambio queda en el historial de precios.' },
  { id: 'ajustar_stock', module: 'vitrina', label: 'Ajustar stock', help: 'Corregir el stock por conteo, merma o pérdida, con su motivo.' },
  { id: 'importar_lote', module: 'vitrina', label: 'Importar en lote', help: 'Cargar o actualizar muchos productos a la vez desde Excel o CSV.' },
  { id: 'registrar_compras', module: 'cuentas', label: 'Registrar compras', help: 'Registrar boletas y facturas de proveedores; al aplicarlas sube el stock y el costo.' },
  { id: 'ver_movimiento_dia', module: 'cuentas', label: 'Ver el movimiento del día', help: 'Ver cuánto se vendió, cobró y gastó hoy, y hacer el cierre de caja.' },
  { id: 'ver_finanzas', module: 'finanzas', label: 'Ver finanzas', help: 'Ver ingresos, gastos, sueldos, impuestos y lo que toca pagar.' },
  { id: 'registrar_finanzas', module: 'finanzas', label: 'Registrar y corregir finanzas', help: 'Añadir, corregir o borrar registros de ingresos y gastos.' },
  { id: 'ver_reportes', module: 'reportes', label: 'Ver reportes', help: 'Ver reportes de ventas, ganancias e inventario y bajarlos en CSV.' },
  { id: 'configuracion', module: 'negocio', label: 'Configuración del negocio', help: 'Cambiar los datos del negocio, el ticket, los colores y las opciones de la caja.' },
  { id: 'respaldo', module: 'negocio', label: 'Respaldo y restauración', help: 'Bajar una copia de todos los datos o restaurarla; restaurar reemplaza lo guardado.' },
  { id: 'gestionar_equipo', module: 'equipo', label: 'Gestionar el equipo', help: 'Crear vendedores, cambiar sus permisos y su PIN, y desactivarlos.' },
  // Bloque 167: al final del catálogo para no mover el orden (ord) de la nube; la pantalla Equipo los agrupa por módulo.
  { id: 'ver_almacen', module: 'almacen', label: 'Ver el almacén', help: 'Ver el resumen del almacén: valor del stock, lo que se acaba, lo que vence y el sobrestock.' },
  { id: 'armar_pedidos', module: 'almacen', label: 'Armar pedidos', help: 'Armar el pedido de la semana a los proveedores según lo que se vende, el stock y el presupuesto.' },
];

/**
 * Bloque 167: los usuarios guardados antes de las casillas del Almacén reciben las que equivalen a lo que ya veían
 * («armar pedidos» quien registraba compras; «ver el almacén» quien tenía cualquier permiso del Almacén). Se aplica
 * una sola vez (migración de datos local y 0044 en la nube), así que después el dueño puede desmarcarlas.
 */
export function withAlmacenPermissions(perms: readonly PermissionId[]): PermissionId[] {
  const out = [...perms];
  if (perms.includes('registrar_compras') && !out.includes('armar_pedidos')) out.push('armar_pedidos');
  const almacen: PermissionId[] = ['registrar_compras', 'ajustar_stock', 'ver_reportes', 'cambiar_precios'];
  if (almacen.some((p) => perms.includes(p)) && !out.includes('ver_almacen')) out.push('ver_almacen');
  return ALL_PERMISSION_IDS.filter((p) => out.includes(p));
}

export const ALL_PERMISSION_IDS: readonly PermissionId[] = PERMISSIONS.map((p) => p.id);

const PERMISSION_SET = new Set<string>(ALL_PERMISSION_IDS);

export function isPermissionId(value: string): value is PermissionId {
  return PERMISSION_SET.has(value);
}

export function permissionById(id: PermissionId): Permission {
  return PERMISSIONS.find((p) => p.id === id)!;
}

/** Catálogo agrupado por módulo, en el orden de MODULE_LABELS (para la pantalla Equipo). */
export function permissionsByModule(): { module: PermissionModule; label: string; permissions: Permission[] }[] {
  return (Object.keys(MODULE_LABELS) as PermissionModule[])
    .map((module) => ({
      module,
      label: MODULE_LABELS[module],
      permissions: PERMISSIONS.filter((p) => p.module === module),
    }))
    .filter((g) => g.permissions.length > 0);
}

const VENDEDOR_DEFAULTS: readonly PermissionId[] = ['vender', 'consultar_precios', 'ver_historial'];

/** Permisos con los que nace cada rol (el owner siempre los tiene todos). */
export function defaultPermissions(role: Role): PermissionId[] {
  if (role === 'vendedor') return [...VENDEDOR_DEFAULTS];
  return [...ALL_PERMISSION_IDS];
}

/** Lo mínimo de un usuario que necesitan las reglas (el `User` completo llega en el bloque 106). */
export interface PermissionSubject {
  id: string;
  role: Role;
  permissions: readonly PermissionId[];
  active: boolean;
}

/** ¿Puede este usuario hacer esto? El owner siempre puede; un usuario desactivado no puede nada. */
export function can(user: PermissionSubject | null | undefined, permission: PermissionId): boolean {
  if (!user || !user.active) return false;
  if (user.role === 'owner') return true;
  return user.permissions.includes(permission);
}

/** Permisos que de verdad tiene el usuario, en el orden del catálogo y sin repetidos ni desconocidos. */
export function effectivePermissions(user: PermissionSubject): PermissionId[] {
  return ALL_PERMISSION_IDS.filter((p) => can(user, p));
}

export function activeOwnerCount(users: readonly PermissionSubject[]): number {
  return users.filter((u) => u.active && u.role === 'owner').length;
}

/**
 * Revisa si `actor` puede guardar `next` (un usuario nuevo o la versión editada de uno existente,
 * incluido desactivarlo) dentro de la lista `users`. Devuelve el problema en español o null si se puede.
 *
 * Reglas:
 * - Solo un owner, o un usuario con «gestionar el equipo», toca el equipo.
 * - Solo un owner crea o cambia owners y admins (antes o después del cambio).
 * - Nadie da permisos que no tiene: cada permiso que se agrega debe tenerlo el actor.
 * - Siempre queda al menos un owner activo.
 */
export function userChangeProblem(
  actor: PermissionSubject,
  users: readonly PermissionSubject[],
  next: PermissionSubject,
): string | null {
  if (!can(actor, 'gestionar_equipo')) return 'No tienes permiso para gestionar el equipo';

  const before = users.find((u) => u.id === next.id) ?? null;
  const touchesHigherRole =
    next.role !== 'vendedor' || (before != null && before.role !== 'vendedor');
  if (touchesHigherRole && actor.role !== 'owner') {
    return 'Solo el dueño puede crear o cambiar administradores y dueños';
  }

  const unknown = next.permissions.filter((p) => !isPermissionId(p));
  if (unknown.length > 0) return `Permiso desconocido: ${unknown.join(', ')}`;

  const previous = new Set<PermissionId>(before ? effectivePermissions(before) : []);
  const added = next.permissions.filter((p) => !previous.has(p));
  const notOwned = added.filter((p) => !can(actor, p));
  if (notOwned.length > 0) {
    const labels = notOwned.map((p) => permissionById(p).label).join(', ');
    return `No puedes dar permisos que no tienes: ${labels}`;
  }

  const after = before ? users.map((u) => (u.id === next.id ? next : u)) : [...users, next];
  if (activeOwnerCount(after) === 0) return 'Debe quedar al menos un dueño activo';

  return null;
}

/** Atajo para desactivar: misma revisión que editar con `active: false`. */
export function deactivateProblem(
  actor: PermissionSubject,
  users: readonly PermissionSubject[],
  targetId: string,
): string | null {
  const target = users.find((u) => u.id === targetId);
  if (!target) return 'No existe ese usuario';
  return userChangeProblem(actor, users, { ...target, active: false });
}
