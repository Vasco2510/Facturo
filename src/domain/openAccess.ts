import type { PermissionId } from './permissions';

/**
 * Acceso abierto (bloque 245, pedido de V45C0 el 2026-12-25, TEMPORAL). Mientras esté prendido, quien cree una cuenta
 * con la app entra solo, como vendedor con estos permisos (los mismos que `pos_open_access_permissions` de 0038).
 */
export const OPEN_ACCESS_PERMISSIONS: readonly PermissionId[] = ['vender', 'consultar_precios', 'ver_historial', 'productos', 'cambiar_precios'];

export const OPEN_ACCESS_TEXT = {
  title: 'Acceso abierto (temporal)',
  on: 'Prendido: cualquiera que cree una cuenta con el enlace entra como vendedor y puede vender, consultar precios, ver el historial, registrar productos y cambiar precios. No puede anular, dar descuentos, ajustar stock, ver finanzas ni tocar el equipo. Cada uno entra con su correo: la bitácora dice quién hizo qué.',
  off: 'Apagado: las cuentas nuevas esperan a que alguien del equipo las active en Equipo › Usuarios.',
  warn: 'Apágalo apenas el equipo tenga sus cuentas: con el enlace, cualquiera podría entrar.',
} as const;
