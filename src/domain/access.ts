/**
 * Qué ve cada usuario en la app (bloques 109 y 110): módulos de la cabecera, sus pantallas y partes de cada pantalla,
 * según `can` (permissions.ts). Lógica pura para poder probarla sin pantallas.
 *
 * Mientras no haya Supabase esto es una barrera para el uso diario; con Supabase (Auth + RLS) las mismas
 * reglas se aplicarán en la base.
 */
import { can, type PermissionId, type PermissionSubject } from './permissions';
import { moduleLabel, type Texts } from './texts';

/** ¿Tiene al menos uno de estos permisos? (lista vacía = cualquiera que haya entrado y esté activo). */
export function canAny(user: PermissionSubject | null | undefined, perms: readonly PermissionId[]): boolean {
  if (!user || !user.active) return false;
  return perms.length === 0 || perms.some((p) => can(user, p));
}

// ---- Módulos de la cabecera (bloque 110) ----

/** Los cinco módulos de Facturo (docs/ROADMAP.md), en el orden de la cabecera. Sus nombres de fábrica están en texts.ts. */
export type AppModule = 'caja' | 'vitrina' | 'almacen' | 'cuentas' | 'finanzas' | 'equipo';

/** Cada pantalla dentro de un módulo. */
export type ModuleSection =
  | 'vender'
  | 'productos'
  | 'registrar'
  | 'promociones'
  | 'etiquetas'
  | 'porciones'
  | 'importar'
  | 'plantilla'
  | 'cargar'
  | 'catalogo'
  | 'ordenar'
  | 'registros'
  | 'mercado'
  | 'estrategia'
  | 'apariencia'
  | 'pedidos'
  | 'movimiento'
  | 'historial'
  | 'cierre'
  | 'turnos'
  | 'inventario'
  | 'estadisticas'
  | 'semana'
  | 'ofertas'
  | 'resumen'
  | 'comprobantes'
  | 'porpagar'
  | 'clientes'
  | 'reportes'
  | 'contador'
  | 'flujo'
  | 'analisis'
  | 'libro'
  | 'usuarios'
  | 'actividad'
  | 'configuracion'
  | 'respaldo';

export interface SectionDef {
  id: ModuleSection;
  label: string;
  /** Se ve con cualquiera de estos permisos. */
  anyOf: readonly PermissionId[];
}

export interface ModuleDef {
  id: AppModule;
  label: string;
  icon: string;
  sections: readonly SectionDef[];
}

export const APP_MODULES: readonly ModuleDef[] = [
  {
    id: 'caja',
    label: 'Caja',
    icon: 'caja',
    sections: [{ id: 'vender', label: 'Caja', anyOf: ['vender', 'consultar_precios'] }],
  },
  {
    id: 'vitrina',
    label: 'Vitrina',
    icon: 'etiqueta',
    sections: [
      { id: 'productos', label: 'Productos', anyOf: ['productos', 'cambiar_precios'] },
      // Alta rápida desde el celular: escanear, dictar y guardar (bloque 183). El mismo permiso que crear productos.
      { id: 'registrar', label: 'Registrar', anyOf: ['productos'] },
      { id: 'promociones', label: 'Promociones', anyOf: ['cambiar_precios'] },
      { id: 'estrategia', label: 'Precios y ofertas', anyOf: ['cambiar_precios'] },
      { id: 'etiquetas', label: 'Etiquetas', anyOf: ['productos', 'cambiar_precios'] },
      // Guía de porciones para el mostrador (bloque 152).
      { id: 'porciones', label: 'Porciones', anyOf: ['productos', 'cambiar_precios'] },
      { id: 'importar', label: 'Importar', anyOf: ['importar_lote'] },
      // Catálogo inicial de bodega peruana, sin códigos ni precios (bloque 155): crea productos, como el alta.
      { id: 'plantilla', label: 'Plantilla', anyOf: ['productos'] },
      // Asistente «Cargar mi tienda» (bloque 158): avance del catálogo y activar los listos. Activa productos: «productos».
      { id: 'cargar', label: 'Cargar mi tienda', anyOf: ['productos'] },
      // Catálogo base (bloque 189): lo ve quien maneja productos; corregirlo es solo del dueño (catalogEdit.canEditCatalog).
      { id: 'catalogo', label: 'Catálogo base', anyOf: ['productos'] },
      // Ordenar nombres importados (bloque 170): propuesta en lote de nombre, marca, contenido y categoría.
      { id: 'ordenar', label: 'Ordenar catálogo', anyOf: ['productos'] },
      // Quién registró cada producto y cuándo (bloque 193): trazabilidad para quien ve los reportes (admin y dueño).
      { id: 'registros', label: 'Registros', anyOf: ['ver_reportes'] },
      // Precios de la competencia (bloque 228): para decidir precios; lo ve quien los cambia o ve los reportes.
      { id: 'mercado', label: 'Mercado', anyOf: ['cambiar_precios', 'ver_reportes'] },
      // Logo, colores, letras y textos (bloque 140): es parte de la configuración del negocio.
      { id: 'apariencia', label: 'Apariencia', anyOf: ['configuracion'] },
    ],
  },
  {
    // El ERP del dueño y el admin (pedido de V45C0, 2026-12-26): lo que llega del proveedor y el stock. La primera
    // pantalla es «Pedidos»: cada factura o boleta leída con IA, revisada y sumada al inventario.
    id: 'almacen',
    label: 'Almacén',
    icon: 'paquete',
    sections: [
      // Bloque 166: la primera pantalla del módulo; desde el 167 tiene su casilla «ver el almacén» (quien ya veía alguna
      // pantalla del Almacén la recibió con la migración de datos).
      { id: 'resumen', label: 'Resumen', anyOf: ['ver_almacen'] },
      { id: 'pedidos', label: 'Pedidos', anyOf: ['registrar_compras'] },
      // Bloque 160: el inventario (recepción, conteos, mermas, proveedores, por reponer) pasa de Cuentas al Almacén. Las
      // demás pantallas de la Etapa J (resumen, proyecciones, pedido de la semana…) llegan con sus bloques 163–166; los
      // vencimientos por lote (161) están dentro de Inventario.
      { id: 'inventario', label: 'Inventario', anyOf: ['ajustar_stock', 'registrar_compras'] },
      // Bloque 162: más y menos vendidos, sin venta en N días, ABC; mismo permiso que los reportes.
      { id: 'estadisticas', label: 'Estadísticas', anyOf: ['ver_reportes'] },
      // Bloque 164: el pedido de la semana (une «por mínimo» y «por ventas»); casilla «armar pedidos» desde el 167.
      { id: 'semana', label: 'Pedido de la semana', anyOf: ['armar_pedidos'] },
      // Bloque 165: ofertas vigentes, sobrestock y el evaluador de promociones del proveedor.
      { id: 'ofertas', label: 'Ofertas', anyOf: ['registrar_compras', 'cambiar_precios'] },
    ],
  },
  {
    id: 'cuentas',
    label: 'Cuentas',
    icon: 'cuaderno',
    sections: [
      // Inicio de Cuentas (bloque 122): el tablero del día contra ayer y la semana pasada.
      { id: 'movimiento', label: 'Movimiento del día', anyOf: ['ver_movimiento_dia'] },
      { id: 'historial', label: 'Historial', anyOf: ['ver_historial'] },
      // Quien vende abre y cierra su turno; el resumen del día pide «ver el movimiento del día».
      { id: 'cierre', label: 'Cierre', anyOf: ['vender', 'ver_movimiento_dia'] },
      { id: 'turnos', label: 'Turnos', anyOf: ['ver_reportes'] },
      // Boletas y facturas de la mercadería que llega, con su foto (bloques 123–125).
      { id: 'comprobantes', label: 'Comprobantes', anyOf: ['registrar_compras'] },
      // Cuentas por pagar a proveedores (bloque 127): pagar pide registrar compras o registrar finanzas.
      { id: 'porpagar', label: 'Por pagar', anyOf: ['registrar_compras', 'ver_finanzas', 'registrar_finanzas'] },
      // Clientes incluye el fiado y los que dejaron de venir.
      { id: 'clientes', label: 'Clientes y fiado', anyOf: ['ver_movimiento_dia', 'ver_finanzas'] },
    ],
  },
  {
    id: 'finanzas',
    label: 'Finanzas',
    icon: 'dinero',
    sections: [
      { id: 'reportes', label: 'Reportes', anyOf: ['ver_reportes'] },
      // Bloque 261: las cifras clave del negocio (ventas, ganancia, horas pico, productos parados, pagos).
      { id: 'analisis', label: 'Análisis', anyOf: ['ver_reportes'] },
      { id: 'contador', label: 'Para el contador', anyOf: ['ver_reportes', 'ver_finanzas'] },
      // Bloque 131: el libro de ingresos y gastos (ventas y compras entran solas; lo demás se anota).
      { id: 'libro', label: 'Ingresos y gastos', anyOf: ['ver_finanzas', 'registrar_finanzas'] },
      // Flujo de caja, pagos, IGV y renta llegan en la Etapa E (bloques 130–137). Bloque 212: la pestaña «Pronto» se
      // quitó del menú hasta que exista (Nielsen 8: no mostrar lo que no se puede usar); el id 'flujo' sigue reservado.
    ],
  },
  {
    id: 'equipo',
    label: 'Equipo',
    icon: 'equipo',
    sections: [
      { id: 'usuarios', label: 'Usuarios', anyOf: ['gestionar_equipo'] },
      { id: 'actividad', label: 'Actividad', anyOf: ['ver_reportes'] },
      // Ajustes del negocio (la Apariencia está en Vitrina › Apariencia desde el bloque 140).
      { id: 'configuracion', label: 'Configuración', anyOf: ['configuracion'] },
      { id: 'respaldo', label: 'Respaldo', anyOf: ['respaldo'] },
    ],
  },
];

export interface VisibleModule {
  id: AppModule;
  label: string;
  icon: string;
  sections: { id: ModuleSection; label: string }[];
}

/**
 * Módulos que ve el usuario, cada uno solo con sus pantallas permitidas; un módulo sin pantallas no aparece.
 * Con `texts`, cada módulo lleva el nombre que el negocio le puso en Vitrina › Apariencia › Textos (bloque 144).
 */
export function visibleModules(user: PermissionSubject | null | undefined, texts?: Pick<Texts, 'moduleNames'>): VisibleModule[] {
  return APP_MODULES.map((m) => ({
    id: m.id,
    label: moduleLabel(m.id, texts),
    icon: m.icon,
    sections: m.sections.filter((s) => canAny(user, s.anyOf)).map(({ id, label }) => ({ id, label })),
  })).filter((m) => m.sections.length > 0);
}

/** ¿En qué módulo está esta pantalla? */
export function moduleOf(section: ModuleSection): AppModule {
  const found = APP_MODULES.find((m) => m.sections.some((s) => s.id === section));
  if (!found) throw new Error(`Pantalla desconocida: ${section}`);
  return found.id;
}

/**
 * Qué se muestra: el módulo y la pantalla pedidos si le corresponden; si no (le quitaron el permiso), la primera
 * pantalla de ese módulo o el primer módulo que tenga. `null` si no ve ninguno.
 */
export function resolveNav(
  user: PermissionSubject | null | undefined,
  wanted: AppModule,
  wantedSection?: ModuleSection,
  texts?: Pick<Texts, 'moduleNames'>,
): { module: VisibleModule; section: ModuleSection } | null {
  const mods = visibleModules(user, texts);
  // Una pantalla que cambió de módulo (bloque 160: Inventario pasó de Cuentas a Almacén) se sigue encontrando.
  const moved = wantedSection ? mods.find((m) => m.id !== wanted && m.sections.some((s) => s.id === wantedSection)) : undefined;
  const inWanted = mods.find((m) => m.id === wanted);
  const mod = (inWanted?.sections.some((s) => s.id === wantedSection) ? inWanted : moved) ?? inWanted ?? mods[0];
  if (!mod) return null;
  const section = mod.sections.find((s) => s.id === wantedSection)?.id ?? mod.sections[0].id;
  return { module: mod, section };
}

// ---- Almacén › Inventario (en Cuentas hasta el bloque 160) ----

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

// ---- Vitrina › Productos ----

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
