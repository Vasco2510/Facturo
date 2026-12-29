import type { DiscountInput } from './discount';
import { formatPEN } from './money';
import type { Cents, Product } from './types';
import { tierFor, tierLabel, wholesaleCents, type WholesaleTier } from './wholesale';

/**
 * Promoción por cantidad de un producto por unidad:
 * - "nxm": lleva N, paga M (p. ej. 3x2).
 * - "nforx": N unidades por un precio fijo (p. ej. 2 por S/ 5.00).
 * Se repite por cada grupo completo: con 3x2, 7 unidades = 2 grupos (2 gratis) + 1 a precio normal.
 */
export interface Promotion {
  id: string;
  productId: string;
  kind: 'nxm' | 'nforx';
  n: number;
  m?: number; // solo nxm
  priceCents?: Cents; // solo nforx: precio del grupo
  from?: string; // YYYY-MM-DD, día local, inclusive
  to?: string; // YYYY-MM-DD, inclusive
  active: boolean;
  createdBy: string;
  createdAt: string;
}

export type PromotionInput = Omit<Promotion, 'id' | 'createdBy' | 'createdAt'>;

const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

export function promotionProblem(p: PromotionInput, product: Product | undefined): string | null {
  if (!product) return 'Elige un producto';
  if (product.unit !== 'und') return 'Las promociones por cantidad son solo para productos por unidad';
  if (!Number.isInteger(p.n) || p.n < 2 || p.n > 100) return 'La cantidad del grupo debe ser un entero de 2 a 100';
  if (p.kind === 'nxm') {
    if (!Number.isInteger(p.m) || p.m! < 1 || p.m! >= p.n) return 'Lo que se paga debe ser un entero menor que lo que se lleva';
  } else {
    if (!Number.isInteger(p.priceCents) || p.priceCents! <= 0) return 'Escribe el precio del grupo';
    if (p.priceCents! >= product.priceCents * p.n) return 'El precio del grupo debe ser menor que comprar las unidades sueltas';
  }
  if ((p.from && !isDay(p.from)) || (p.to && !isDay(p.to))) return 'Fecha inválida';
  if (p.from && p.to && p.from > p.to) return 'La fecha de inicio es posterior al fin';
  return null;
}

export function promotionLabel(p: Pick<Promotion, 'kind' | 'n' | 'm' | 'priceCents'>): string {
  return p.kind === 'nxm' ? `Lleva ${p.n}, paga ${p.m}` : `${p.n} por ${formatPEN(p.priceCents ?? 0)}`;
}

export function isPromotionOn(p: Promotion, day: string): boolean {
  return p.active && (!p.from || p.from <= day) && (!p.to || day <= p.to);
}

/** Céntimos que descuenta la promoción para esa cantidad (0 si no alcanza un grupo o no es entera). */
export function promotionCents(p: Pick<Promotion, 'kind' | 'n' | 'm' | 'priceCents'>, quantity: number, unitPriceCents: Cents): Cents {
  if (!Number.isInteger(quantity) || quantity < p.n) return 0;
  const groups = Math.floor(quantity / p.n);
  const perGroup = p.kind === 'nxm' ? (p.n - (p.m ?? p.n)) * unitPriceCents : p.n * unitPriceCents - (p.priceCents ?? p.n * unitPriceCents);
  return Math.max(0, groups * perGroup);
}

/** La promoción vigente que más descuenta para esta línea, si hay alguna. */
export function bestPromotion(promos: Promotion[], productId: string, quantity: number, unitPriceCents: Cents, day: string): { promo: Promotion; cents: Cents } | null {
  let best: { promo: Promotion; cents: Cents } | null = null;
  for (const p of promos) {
    if (p.productId !== productId || !isPromotionOn(p, day)) continue;
    const cents = promotionCents(p, quantity, unitPriceCents);
    if (cents > 0 && (!best || cents > best.cents)) best = { promo: p, cents };
  }
  return best;
}

/** El descuento de línea que deja la promoción (sin PIN: lo configuró un admin). */
export function promotionDiscount(promo: Promotion, cents: Cents): DiscountInput {
  return { kind: 'amount', value: cents, reason: `Promo: ${promotionLabel(promo)}`, approvedBy: 'Promoción', promotionId: promo.id };
}

/** El descuento de línea que deja el precio por mayor. */
export function wholesaleDiscount(tier: WholesaleTier, cents: Cents, unit: string | undefined): DiscountInput {
  return { kind: 'amount', value: cents, reason: `Por mayor: ${tierLabel(tier, unit === 'kg' ? 'kg' : 'und')}`, approvedBy: 'Precio por mayor', wholesale: true };
}

/**
 * Líneas con la promoción o el precio por mayor aplicados donde no hay un descuento manual. No se suman:
 * se usa el que más le conviene al cliente. La caja la usa para mostrar el total; el repositorio la vuelve
 * a calcular al registrar, con los datos del catálogo.
 */
export function withPromotions<L extends { productId: string; unitPriceCents: Cents; quantity: number; unit?: string; discount?: DiscountInput; wholesale?: WholesaleTier[]; bulk?: { form: string } }>(
  lines: L[],
  promos: Promotion[],
  day: string,
): L[] {
  return lines.map((l) => {
    if (l.discount) return l;
    // A granel por monto o porción el precio ya está dicho: no hay promoción ni precio por mayor (bloque 151).
    if (l.bulk && l.bulk.form !== 'weight') return l;
    const best = l.unit === 'kg' || promos.length === 0 ? null : bestPromotion(promos, l.productId, l.quantity, l.unitPriceCents, day);
    const w = wholesaleCents(l.wholesale, l.quantity, l.unitPriceCents);
    if (w > 0 && w > (best?.cents ?? 0)) return { ...l, discount: wholesaleDiscount(tierFor(l.wholesale, l.quantity)!, w, l.unit) };
    return best ? { ...l, discount: promotionDiscount(best.promo, best.cents) } : l;
  });
}
