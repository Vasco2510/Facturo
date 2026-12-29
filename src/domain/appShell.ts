/**
 * Bloque 256: distribución de la app como las apps del mercado (Shopify POS, Square, Loyverse).
 *
 * - PC (≥ 1024 px): barra lateral fija con Inicio y los módulos; el módulo abierto muestra sus pantallas debajo.
 * - Celular y tableta: franja superior corta (atrás, inicio, quién, menú) y barra inferior con Inicio y hasta 4
 *   módulos; los demás siguen en el menú.
 *   En las pantallas con su propia barra de acción abajo (Caja, Registrar) la barra inferior se oculta, como hacen
 *   las apps en los flujos enfocados; ahí se vuelve con «Atrás» o «Inicio» de la franja superior.
 *
 * Lógica pura: el componente solo dibuja lo que esto decide.
 */
import type { AppModule, ModuleSection, VisibleModule } from './access';

/** Módulos que caben en la barra inferior, además de Inicio (5 botones, como en las apps). */
export const BOTTOM_NAV_MODULES = 4;

/** Ancho desde el que la barra lateral reemplaza a la barra inferior (igual que el CSS). */
export const SIDEBAR_MIN_PX = 1024;

export interface BottomNav {
  /** Módulos con botón propio, en el orden de la cabecera. */
  items: VisibleModule[];
  /** Hay más módulos que botones: los demás están en el menú. */
  overflow: boolean;
}

/** Botones de la barra inferior. El módulo abierto siempre se ve, aunque esté después de los primeros. */
export function bottomNavItems(modules: readonly VisibleModule[], current?: AppModule | 'inicio', max = BOTTOM_NAV_MODULES): BottomNav {
  const items = modules.slice(0, max);
  const open = current && current !== 'inicio' ? modules.find((m) => m.id === current) : undefined;
  if (open && !items.some((m) => m.id === open.id) && items.length > 0) items[items.length - 1] = open;
  return { items, overflow: modules.length > items.length };
}

/** Pantallas que tienen su propia barra fija abajo en el celular: ahí no va la barra inferior. */
const FOCUSED: readonly ModuleSection[] = ['vender', 'registrar'];

/** ¿Se muestra la barra inferior en el celular para este lugar? */
export function showBottomNav(place: { kind: 'inicio' } | { kind: 'pin' } | { kind: 'pantalla'; section: ModuleSection }): boolean {
  if (place.kind === 'pin') return false;
  if (place.kind === 'inicio') return true;
  return !FOCUSED.includes(place.section);
}
