/**
 * Qué ve cada usuario en la app (bloque 109): pestañas, secciones de Admin y partes de cada pantalla,
 * según `can` (permissions.ts). Lógica pura para poder probarla sin pantallas.
 *
 * Mientras no haya Supabase esto es una barrera para el uso diario; con Supabase (Auth + RLS) las mismas
 * reglas se aplicarán en la base.
 */
import { can, type PermissionId, type PermissionSubject } from './permissions';

/** ¿Tiene al menos uno de estos permisos? (lista vacía = cualquiera que haya entrado y esté activo). */
export function canAny(user: PermissionSubject | null | undefined, perms: readonly PermissionId[]): boolean {
  if (!user || !user.active) return false;
  return perms.length === 0 || perms.some((p) => can(user, p));
}

// ---- Pestañas de la cabecera ----

export type AppTab = 'caja' | 'historial' | 'cierre';

export const APP_TABS: readonly { id: AppTab; label: string; anyOf: readonly PermissionId[] }[] = [
  { id: 'caja', label: 'Caja', anyOf: ['vender', 'consultar_precios'] },
  { id: 'historial', label: 'Historial', anyOf: ['ver_historial'] },
  // Quien vende abre y cierra su turno; el resumen del día pide «ver el movimiento del día».
  { id: 'cierre', label: 'Cierre', anyOf: ['vender', 'ver_movimiento_dia'] },
];

export function visibleAppTabs(user: PermissionSubject | null | undefined): { id: AppTab; label: string }[] {
  return APP_TABS.filter((t) => canAny(user, t.anyOf)).map(({ id, label }) => ({ id, label }));
}

// ---- Secciones de Admin ----

export type AdminSection =
  | 'productos'
  | 'inventario'
  | 'promociones'
  | 'reportes'
  | 'clientes'
  | 'etiquetas'
  | 'actividad'
  | 'configuracion'
  | 'respaldo'
  | 'equipo'
  | 'pin';

export const ADMIN_SECTIONS: readonly { id: AdminSection; label: string; anyOf: readonly PermissionId[] }[] = [
  { id: 'productos', label: 'Productos', anyOf: ['productos', 'cambiar_precios', 'importar_lote'] },
  { id: 'inventario', label: 'Inventario', anyOf: ['ajustar_stock', 'registrar_compras'] },
  { id: 'promociones', label: 'Promociones', anyOf: ['cambiar_precios'] },
  { id: 'reportes', label: 'Reportes', anyOf: ['ver_reportes'] },
  { id: 'clientes', label: 'Clientes', anyOf: ['ver_movimiento_dia', 'ver_finanzas'] },
  { id: 'etiquetas', label: 'Etiquetas', anyOf: ['productos', 'cambiar_precios'] },
  { id: 'actividad', label: 'Actividad', anyOf: ['ver_reportes'] },
  { id: 'configuracion', label: 'Configuración', anyOf: ['configuracion'] },
  { id: 'respaldo', label: 'Respaldo', anyOf: ['respaldo'] },
  { id: 'equipo', label: 'Equipo', anyOf: ['gestionar_equipo'] },
  // Cambiar el PIN propio: cualquiera que entre a Admin.
  { id: 'pin', label: 'Cambiar mi PIN', anyOf: [] },
];

export function visibleAdminSections(user: PermissionSubject | null | undefined): { id: AdminSection; label: string }[] {
  return ADMIN_SECTIONS.filter((s) => canAny(user, s.anyOf)).map(({ id, label }) => ({ id, label }));
}

/** ¿Ve el botón Admin? Solo si alguna sección (aparte de «Cambiar mi PIN») le corresponde. */
export function canEnterAdminSections(user: PermissionSubject | null | undefined): boolean {
  return visibleAdminSections(user).some((s) => s.id !== 'pin');
}

// ---- Admin › Inventario ----

export type InventoryMode =
  | 'recepcion'
  | 'conteo'
  | 'categoria'
  | 'mermas'
  | 'devolucion'
  | 'reponer'
  | 'vencimientos'
  | 'compras'
  | 'proveedores';

export const INVENTORY_MODES: readonly { id: InventoryMode; label: string; anyOf: readonly PermissionId[] }[] = [
  { id: 'recepcion', label: 'Recepción', anyOf: ['registrar_compras'] },
  { id: 'conteo', label: 'Conteo / ajuste', anyOf: ['ajustar_stock'] },
  { id: 'categoria', label: 'Conteo por categoría', anyOf: ['ajustar_stock'] },
  { id: 'mermas', label: 'Mermas', anyOf: ['ajustar_stock'] },
  { id: 'devolucion', label: 'Devolver a proveedor', anyOf: ['registrar_compras'] },
  { id: 'reponer', label: 'Por reponer', anyOf: ['registrar_compras', 'ajustar_stock'] },
  { id: 'vencimientos', label: 'Vencimientos', anyOf: ['ajustar_stock', 'productos'] },
  { id: 'compras', label: 'Compras', anyOf: ['registrar_compras'] },
  { id: 'proveedores', label: 'Proveedores', anyOf: ['registrar_compras'] },
];

export function visibleInventoryModes(user: PermissionSubject | null | undefined): { id: InventoryMode; label: string }[] {
  return INVENTORY_MODES.filter((m) => canAny(user, m.anyOf)).map(({ id, label }) => ({ id, label }));
}

// ---- Admin › Productos ----

/** Qué partes de Productos puede usar. */
export interface ProductsAccess {
  /** Crear, editar y desactivar productos. */
  edit: boolean;
  /** Cambiar precios (al editar, en lote y programados). */
  prices: boolean;
  /** Ajustar el stock por conteo desde la lista. */
  stock: boolean;
  /** Importar productos en lote (CSV). */
  importBatch: boolean;
  /** Registrar un ingreso de mercadería desde la lista. */
  receive: boolean;
}

export function productsAccess(user: PermissionSubject | null | undefined): ProductsAccess {
  return {
    edit: can(user, 'productos'),
    prices: can(user, 'cambiar_precios'),
    stock: can(user, 'ajustar_stock'),
    importBatch: can(user, 'importar_lote'),
    receive: can(user, 'registrar_compras'),
  };
}
