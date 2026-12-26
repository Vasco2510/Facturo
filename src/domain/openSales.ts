/**
 * Bloque 259: varias ventas abiertas a la vez (4 clientes, cada uno con su lista). La venta que se atiende está en el
 * carrito; las demás son ventas en espera (`heldSales.ts`). Esta barrita las junta en un orden fijo (el de llegada) y
 * nombra a cada cliente: su nombre si lo dio, si no el producto más raro que lleva (el que los otros clientes abiertos
 * no llevan). Lógica pura; la pantalla está en `components/OpenSalesBar.tsx`.
 */
import { lineTotal } from './cart';
import { heldItems, type HeldSale } from './heldSales';
import type { CartLine } from './types';

/** Id de la venta que está en el carrito. */
export const CURRENT_SALE = 'actual';
export const NEW_CUSTOMER_LABEL = 'Cliente nuevo';
const LABEL_MAX = 28;

export interface OpenSale {
  id: string;
  /** Nombre o nota que dio el vendedor («señora de rojo»); vacío = se nombra por su producto más raro. */
  note: string;
  lines: CartLine[];
  /** Cuándo empezó (ISO): da el orden de la barrita, que no cambia al pasar de un cliente a otro. */
  openedAt: string;
}

export interface SaleChip {
  id: string;
  label: string;
  /** El nombre salió de un producto (no lo dio el vendedor). */
  byProduct: boolean;
  /** El vendedor le puso nombre o nota. */
  named: boolean;
  items: number;
  totalCents: number;
  active: boolean;
  lines: { name: string; quantity: number; unit: 'und' | 'kg' }[];
}

const short = (s: string) => (s.length > LABEL_MAX ? `${s.slice(0, LABEL_MAX - 1).trimEnd()}…` : s);

/**
 * Nombre de cada venta. Para las que no tienen nota: el producto que menos otras ventas llevan (0 = solo este cliente);
 * a igualdad, el más caro (se recuerda mejor: «el del aceite») y luego por nombre. Si dos quedan con el mismo nombre se
 * numeran; una venta sin productos es «Cliente nuevo».
 */
export function saleLabels(sales: OpenSale[]): Map<string, { label: string; byProduct: boolean }> {
  const holders = new Map<string, number>();
  for (const s of sales) for (const id of new Set(s.lines.map((l) => l.productId))) holders.set(id, (holders.get(id) ?? 0) + 1);
  const out = new Map<string, { label: string; byProduct: boolean }>();
  for (const s of sales) {
    const note = s.note.trim();
    if (note) {
      out.set(s.id, { label: short(note), byProduct: false });
      continue;
    }
    if (!s.lines.length) {
      out.set(s.id, { label: NEW_CUSTOMER_LABEL, byProduct: false });
      continue;
    }
    const pick = [...s.lines].sort(
      (a, b) =>
        (holders.get(a.productId) ?? 1) - (holders.get(b.productId) ?? 1) ||
        b.unitPriceCents - a.unitPriceCents ||
        a.name.localeCompare(b.name, 'es'),
    )[0];
    out.set(s.id, { label: short(pick.name), byProduct: true });
  }
  // Nombres repetidos (dos clientes con la misma nota, o con la misma lista): «Arroz», «Arroz (2)».
  const seen = new Map<string, number>();
  for (const s of sales) {
    const v = out.get(s.id)!;
    const n = (seen.get(v.label) ?? 0) + 1;
    seen.set(v.label, n);
    if (n > 1) out.set(s.id, { ...v, label: `${v.label} (${n})` });
  }
  return out;
}

/** Junta la venta del carrito con las que esperan, en orden de llegada. */
export function openSales(current: { lines: CartLine[]; note: string; openedAt: string }, held: HeldSale[]): OpenSale[] {
  const all: OpenSale[] = [
    ...held.map((h) => ({ id: h.id, note: h.note, lines: h.lines, openedAt: h.openedAt ?? h.at })),
    { id: CURRENT_SALE, note: current.note, lines: current.lines, openedAt: current.openedAt },
  ];
  return all.sort((a, b) => a.openedAt.localeCompare(b.openedAt) || (a.id === CURRENT_SALE ? 1 : b.id === CURRENT_SALE ? -1 : 0));
}

/** Se considera que hay varios clientes cuando hay más de una venta abierta (la del carrito cuenta aunque esté vacía). */
export function showOpenSales(held: HeldSale[]): boolean {
  return held.length > 0;
}

/** Botones de la barrita: uno por cliente, con su nombre, artículos e importe aproximado. */
export function saleChips(sales: OpenSale[]): SaleChip[] {
  const labels = saleLabels(sales);
  return sales.map((s) => {
    const l = labels.get(s.id)!;
    return {
      id: s.id,
      label: l.label,
      byProduct: l.byProduct,
      named: s.note.trim() !== '',
      items: heldItems(s),
      totalCents: s.lines.reduce((a, x) => a + lineTotal(x), 0),
      active: s.id === CURRENT_SALE,
      lines: s.lines.map((x) => ({ name: x.name, quantity: x.quantity, unit: x.unit === 'kg' ? 'kg' : 'und' })),
    };
  });
}
