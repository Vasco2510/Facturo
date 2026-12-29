/**
 * Estilo de la app (bloque 142), editable desde Vitrina › Apariencia › Estilo: esquinas, densidad y tamaño de los
 * botones de la Caja. Cada opción se vuelve variables CSS (`styleToCssVars`) que usa styles.css; lógica pura y probada.
 */
import { CART_LIST_OPTIONS, type CartListId } from './cartCompact';

export type CornerId = 'rectas' | 'suaves' | 'redondas';
export type DensityId = 'compacta' | 'normal' | 'amplia';
export type CashButtonsId = 'normal' | 'grande' | 'enorme';
export type { CartListId } from './cartCompact';

export interface Style {
  corners: CornerId;
  density: DensityId;
  /** Tamaño de los botones de la Caja (más grandes = más fáciles de tocar en el celular). */
  cashButtons: CashButtonsId;
  /** Lista de la venta (bloque 265): automática (compacta desde 4 productos), siempre normal o siempre compacta. */
  cartList: CartListId;
}

/** Lo de fábrica se ve igual que antes del bloque 142. */
export const DEFAULT_STYLE: Style = { corners: 'suaves', density: 'normal', cashButtons: 'normal', cartList: 'auto' };

interface Option<T extends string> {
  id: T;
  label: string;
  help: string;
  vars: Record<string, string>;
}

export const CORNER_OPTIONS: readonly Option<CornerId>[] = [
  { id: 'rectas', label: 'Rectas', help: 'Sin curvas: serio y ordenado.', vars: { '--radius': '0px', '--radius-btn': '0px', '--radius-card': '0px' } },
  { id: 'suaves', label: 'Suaves', help: 'Un poco curvas: el de fábrica.', vars: { '--radius': '8px', '--radius-btn': '8px', '--radius-card': '10px' } },
  { id: 'redondas', label: 'Redondas', help: 'Botones como píldoras: amigable.', vars: { '--radius': '14px', '--radius-btn': '999px', '--radius-card': '18px' } },
];

export const DENSITY_OPTIONS: readonly Option<DensityId>[] = [
  { id: 'compacta', label: 'Compacta', help: 'Entra más en la pantalla.', vars: { '--pad-y': '0.4rem', '--pad-x': '0.6rem', '--gap': '0.35rem', '--card-pad': '0.6rem', '--tap': '40px' } },
  { id: 'normal', label: 'Normal', help: 'El de fábrica.', vars: { '--pad-y': '0.6rem', '--pad-x': '0.8rem', '--gap': '0.5rem', '--card-pad': '1rem', '--tap': '44px' } },
  { id: 'amplia', label: 'Amplia', help: 'Más aire y botones más altos: fácil de tocar.', vars: { '--pad-y': '0.8rem', '--pad-x': '1rem', '--gap': '0.75rem', '--card-pad': '1.25rem', '--tap': '52px' } },
];

export const CASH_BUTTON_OPTIONS: readonly Option<CashButtonsId>[] = [
  { id: 'normal', label: 'Normales', help: 'Como el resto de la app.', vars: { '--cash-btn-height': '44px', '--cash-btn-font': '1rem' } },
  { id: 'grande', label: 'Grandes', help: 'Para tocar rápido con el pulgar.', vars: { '--cash-btn-height': '56px', '--cash-btn-font': '1.15rem' } },
  { id: 'enorme', label: 'Enormes', help: 'Para pantallas táctiles o vista cansada.', vars: { '--cash-btn-height': '72px', '--cash-btn-font': '1.35rem' } },
];

function pick<T extends string>(opts: readonly Option<T>[], raw: unknown, fallback: T): T {
  return opts.some((o) => o.id === raw) ? (raw as T) : fallback;
}

/** Completa con lo de fábrica lo que falte o no se reconozca (datos guardados antes del bloque 142). */
export function normalizeStyle(raw: unknown): Style {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    corners: pick(CORNER_OPTIONS, r.corners, DEFAULT_STYLE.corners),
    density: pick(DENSITY_OPTIONS, r.density, DEFAULT_STYLE.density),
    cashButtons: pick(CASH_BUTTON_OPTIONS, r.cashButtons, DEFAULT_STYLE.cashButtons),
    cartList: CART_LIST_OPTIONS.some((o) => o.id === r.cartList) ? (r.cartList as CartListId) : DEFAULT_STYLE.cartList,
  };
}

export function sameStyle(a: Style, b: Style): boolean {
  return a.corners === b.corners && a.density === b.density && a.cashButtons === b.cashButtons && a.cartList === b.cartList;
}

function varsOf<T extends string>(opts: readonly Option<T>[], id: T): Record<string, string> {
  return (opts.find((o) => o.id === id) ?? opts[0]).vars;
}

/** Variables CSS del estilo: esquinas (--radius*), densidad (--pad-*, --gap, --card-pad, --tap) y Caja (--cash-btn-*). */
export function styleToCssVars(s: Style): Record<string, string> {
  const n = normalizeStyle(s);
  return { ...varsOf(CORNER_OPTIONS, n.corners), ...varsOf(DENSITY_OPTIONS, n.density), ...varsOf(CASH_BUTTON_OPTIONS, n.cashButtons) };
}
