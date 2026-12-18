/**
 * Consultar precio (bloque 118): la ficha que ve el vendedor al escanear en modo «Consultar».
 * Solo lee: no toca el carrito ni el stock. La caja la dibuja tal cual y un toque agrega el producto.
 */
import { productLabel } from './productProfile';
import { comboSummary } from './combos';
import { formatPEN } from './money';
import { isPromotionOn, promotionCents, promotionLabel, type Promotion } from './promotions';
import type { Cents, Product } from './types';
import { tierLabel } from './wholesale';

export interface PriceCardPromo {
  id: string;
  label: string; // "Lleva 3, paga 2"
  detail: string; // "3 por S/ 9.00 (ahorra S/ 4.50)"
  until?: string; // "hasta el 31/12"
}

export interface PriceCard {
  productId: string;
  name: string;
  barcode: string;
  category?: string;
  photo: string | null;
  priceCents: Cents;
  priceText: string; // "S/ 4.50 c/u" o "S/ 6.00 el kg"
  wholesale: string[]; // "desde 12 a S/ 4.20 c/u"
  promotions: PriceCardPromo[];
  stock: number;
  stockText: string; // "Stock: 12 und", "Stock: 1.25 kg", "Alcanzan 3 (por sus partes)", "Sin stock"
  stockLevel: 'ok' | 'bajo' | 'agotado';
  comboText?: string; // "1 × Gaseosa + 2 × Galleta"
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** "2026-12-31" → "31/12". */
function shortDay(day: string): string {
  const [, m, d] = day.split('-');
  return `${d}/${m}`;
}

function stockOf(product: Product): Pick<PriceCard, 'stockText' | 'stockLevel'> {
  const stock = round3(product.stock);
  const level: PriceCard['stockLevel'] = stock <= 0 ? 'agotado' : product.minStock > 0 && stock <= product.minStock ? 'bajo' : 'ok';
  if (product.combo?.length) {
    return { stockLevel: level, stockText: stock <= 0 ? 'Sin stock: falta alguna parte del combo' : `Alcanzan ${stock} (por el stock de sus partes)` };
  }
  if (stock <= 0) return { stockLevel: level, stockText: stock < 0 ? `Sin stock (registrado: ${stock} ${product.unit})` : 'Sin stock' };
  return { stockLevel: level, stockText: `Stock: ${stock} ${product.unit}${level === 'bajo' ? `, mínimo ${product.minStock}: reponer` : ''}` };
}

/**
 * Arma la ficha de un producto. `promotions` puede traer las de todos los productos: se usan solo las
 * vigentes ese día (`day` = AAAA-MM-DD local) de este producto, de la que más ahorra a la que menos.
 * `products` sirve para nombrar las partes de un combo (su stock ya viene calculado por el repositorio).
 */
export function priceCard(
  product: Product,
  opts: { promotions?: Promotion[]; products?: Product[]; day: string; photo?: string | null },
): PriceCard {
  const unitWord = product.unit === 'kg' ? 'el kg' : 'c/u';
  const promotions = product.unit === 'kg'
    ? []
    : (opts.promotions ?? [])
        .filter((p) => p.productId === product.id && isPromotionOn(p, opts.day))
        .map((p) => {
          const save = promotionCents(p, p.n, product.priceCents);
          return { p, save, pay: p.n * product.priceCents - save };
        })
        .filter((x) => x.save > 0)
        .sort((a, b) => b.save / b.p.n - a.save / a.p.n)
        .map(({ p, save, pay }) => ({
          id: p.id,
          label: promotionLabel(p),
          detail: `${p.n} por ${formatPEN(pay)} (ahorra ${formatPEN(save)})`,
          ...(p.to ? { until: `hasta el ${shortDay(p.to)}` } : {}),
        }));
  return {
    productId: product.id,
    name: productLabel(product),
    barcode: product.barcode,
    ...(product.category ? { category: product.category } : {}),
    photo: opts.photo ?? null,
    priceCents: product.priceCents,
    priceText: `${formatPEN(product.priceCents)} ${unitWord}`,
    wholesale: (product.wholesale ?? []).filter((t) => t.priceCents < product.priceCents).map((t) => tierLabel(t, product.unit)),
    promotions,
    stock: round3(product.stock),
    ...stockOf(product),
    ...(product.combo?.length ? { comboText: comboSummary(product.combo, opts.products ?? []) } : {}),
  };
}
