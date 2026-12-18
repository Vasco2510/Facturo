/**
 * Caja táctil para el celular (bloque 119): reglas puras de la Caja en pantallas angostas.
 * - `cartCount` y `cashBarSummary`: el texto del botón Cobrar fijo abajo («3 productos · S/ 12.50»).
 * - `cashTouchSizes` y `touchReview`: los tamaños táctiles que salen de las variables del estilo (bloque 142),
 *   con las mismas fórmulas que styles.css usa en `@media (max-width: 640px)`. Nada queda bajo 44 px.
 */
import { formatPEN } from './money';
import { CASH_BUTTON_OPTIONS, DENSITY_OPTIONS, normalizeStyle, type Style } from './style';
import type { CartLine, Cents } from './types';

/** Ancho máximo (px) en que la Caja cambia a su forma de celular. Debe coincidir con styles.css. */
export const NARROW_MAX_WIDTH = 640;
/** Tamaño táctil mínimo recomendado (Apple 44 pt; Android 48 dp). */
export const MIN_TOUCH_PX = 44;
/** Los botones + y − del carrito, en el celular, nunca bajan de este tamaño (se tocan con el pulgar a ciegas). */
export const QTY_TOUCH_PX = 48;

/** Productos del carrito: unidades de los que van por unidad y 1 por cada línea a granel (0,750 kg es «1 producto»). */
export function cartCount(lines: readonly Pick<CartLine, 'quantity' | 'unit'>[]): number {
  return lines.reduce((n, l) => n + (l.unit === 'kg' ? (l.quantity > 0 ? 1 : 0) : Math.max(0, Math.round(l.quantity))), 0);
}

/** «1 producto · S/ 4.80», «3 productos · S/ 12.50» o «Carrito vacío». */
export function cashBarSummary(lines: readonly Pick<CartLine, 'quantity' | 'unit'>[], totalCents: Cents): string {
  const n = cartCount(lines);
  if (n === 0) return 'Carrito vacío';
  return `${n} ${n === 1 ? 'producto' : 'productos'} · ${formatPEN(totalCents)}`;
}

function px(value: string | undefined, fallback: number): number {
  const n = value ? Number.parseFloat(value) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

export interface CashTouchSizes {
  /** Cualquier botón de la Caja en el celular: max(44, --tap, --cash-btn-height). */
  button: number;
  /** + y − del carrito: max(48, --cash-btn-height). */
  qty: number;
  /** Botón Cobrar fijo abajo: max(56, --cash-btn-height). */
  payBar: number;
  /** Botones del diálogo de cobro a pantalla completa: max(44, --tap, --cash-btn-height). */
  dialog: number;
}

/** Tamaños táctiles de la Caja en el celular según el estilo elegido (misma fórmula que styles.css). */
export function cashTouchSizes(style: Style): CashTouchSizes {
  const s = normalizeStyle(style);
  const tap = px(DENSITY_OPTIONS.find((o) => o.id === s.density)?.vars['--tap'], MIN_TOUCH_PX);
  const cash = px(CASH_BUTTON_OPTIONS.find((o) => o.id === s.cashButtons)?.vars['--cash-btn-height'], MIN_TOUCH_PX);
  const button = Math.max(MIN_TOUCH_PX, tap, cash);
  return { button, qty: Math.max(QTY_TOUCH_PX, cash), payBar: Math.max(56, cash), dialog: button };
}

export interface TouchCheck {
  control: string;
  px: number;
  ok: boolean;
}

const LABELS: Record<keyof CashTouchSizes, string> = {
  button: 'Botones de la Caja (Cámara, Buscar, Consultar, ✕, Desc.)',
  qty: 'Botones + y − del carrito',
  payBar: 'Botón Cobrar fijo abajo',
  dialog: 'Botones del diálogo de cobro',
};

/** Revisión de tamaños táctiles: cada control con su alto mínimo y si cumple los 44 px. */
export function touchReview(style: Style): TouchCheck[] {
  const sizes = cashTouchSizes(style);
  return (Object.keys(LABELS) as (keyof CashTouchSizes)[]).map((k) => ({ control: LABELS[k], px: sizes[k], ok: sizes[k] >= MIN_TOUCH_PX }));
}
