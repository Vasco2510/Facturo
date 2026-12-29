import { productCost } from './margin';
import { productLabel } from './productProfile';
import type { Projections } from './projection';
import { isPromotionOn, promotionLabel, type Promotion } from './promotions';
import type { Cents, Product } from './types';

/**
 * Sobrestock y ofertas de la tienda (bloque 165, Almacén › Ofertas). Sobrestock = productos activos con stock cuya
 * cobertura (stock ÷ venta esperada por día, bloque 163) pasa de N días, o que no se venden. Se sugiere ponerlos en
 * oferta (Vitrina › Precios y ofertas arma la oferta con su margen).
 */

export const OVERSTOCK_DAYS = [30, 60, 90, 180] as const;
export const DEFAULT_OVERSTOCK_DAYS = 60;

export interface OverstockRow {
  productId: string;
  name: string;
  stock: number;
  perDay: number;
  /** Días que dura el stock; null = no se vende. */
  coverDays: number | null;
  /** A costo; undefined sin costo. */
  valueCents?: Cents;
  /** Tiene una promoción vigente hoy. */
  onOffer: boolean;
}

export function overstockList(products: Product[], proj: Projections, promotions: Promotion[], today: string, days = DEFAULT_OVERSTOCK_DAYS): OverstockRow[] {
  const offered = new Set(promotions.filter((p) => isPromotionOn(p, today)).map((p) => p.productId));
  const out: OverstockRow[] = [];
  for (const p of products) {
    if (!p.active || p.combo?.length || p.stock <= 0) continue;
    const perDay = proj.byProduct.get(p.id)?.perDay ?? 0;
    const coverDays = perDay > 0 ? Math.round(p.stock / perDay) : null;
    if (coverDays != null && coverDays <= days) continue;
    const cost = productCost(p, products);
    out.push({
      productId: p.id, name: productLabel(p), stock: p.stock, perDay, coverDays, onOffer: offered.has(p.id),
      ...(cost != null ? { valueCents: Math.round(cost * p.stock) } : {}),
    });
  }
  // Primero lo que más plata tiene parada; los que no se venden, antes que los lentos con el mismo valor.
  return out.sort((a, b) => (b.valueCents ?? 0) - (a.valueCents ?? 0) || (a.coverDays == null ? -1 : 0) - (b.coverDays == null ? -1 : 0) || a.name.localeCompare(b.name, 'es'));
}

export interface StoreOffer {
  id: string;
  productId: string;
  name: string;
  label: string;
  /** Último día (inclusive), si tiene. */
  to?: string;
}

/** Promociones vigentes hoy, por producto. */
export function storeOffers(promotions: Promotion[], products: Product[], today: string): StoreOffer[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  return promotions
    .filter((p) => isPromotionOn(p, today))
    .map((p) => ({ id: p.id, productId: p.productId, name: byId.get(p.productId) ? productLabel(byId.get(p.productId)!) : p.productId, label: promotionLabel(p), ...(p.to ? { to: p.to } : {}) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}
