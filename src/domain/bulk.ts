/**
 * Formas de vender a granel (bloque 150): un producto en kg puede venderse por peso, por monto («S/ 0.50 de apio»)
 * y/o por porciones fijas («atado chico S/ 0.50 ≈ 3 tallos»), con un monto mínimo por venta y un control de stock
 * elegible. Funciones puras: la Caja (bloque 151) y las guías (152) las usan sin tocar el almacenamiento.
 */
import { productLabel } from './productProfile';
import { formatPEN } from './money';
import { roundQty } from './scale';
import type { Cents, Product } from './types';

/** Cómo se controla el stock de lo que se vende a granel. */
export type StockControl = 'exact' | 'approx' | 'none';

export const STOCK_CONTROL_LABEL: Record<StockControl, string> = {
  exact: 'Exacto (se descuenta lo pesado)',
  approx: 'Aproximado (se descuenta lo estimado y el conteo corrige)',
  none: 'Sin control (solo dinero)',
};

/** Una porción fija con nombre, precio y cantidad aproximada. */
export interface BulkPortion {
  id: string;
  name: string; // «Atado chico»
  priceCents: Cents; // lo que se cobra por una porción, IGV incluido
  grams: number; // peso aproximado en gramos: lo que se descuenta del stock
  pieces?: number; // unidades aproximadas («≈ 3 tallos»), solo para mostrar
}

export interface BulkSelling {
  byWeight: boolean;
  byAmount: boolean;
  portions: BulkPortion[];
  minAmountCents?: Cents; // monto mínimo por venta
  stockControl: StockControl;
}

export const MAX_PORTIONS = 8;
export const MAX_PORTION_GRAMS = 50_000;

/** Lo que tenía todo producto en kg antes de este bloque: se vende por peso y el stock es exacto. */
export const DEFAULT_BULK: BulkSelling = { byWeight: true, byAmount: false, portions: [], stockControl: 'exact' };

/** Formas de venta de un producto: las suyas, o por peso exacto si es de kg y no tiene; `null` si se vende por unidad. */
export function bulkOf(p: Pick<Product, 'unit' | 'bulk'>): BulkSelling | null {
  if (p.unit !== 'kg') return null;
  return p.bulk ?? { ...DEFAULT_BULK, portions: [] };
}

/** Valida y deja limpio lo que llega de un formulario o de la nube. */
export function cleanBulk(raw: BulkSelling, unit: 'und' | 'kg'): { error: string } | { bulk: BulkSelling } {
  if (unit !== 'kg') return { error: 'Solo un producto en kg puede venderse a granel' };
  if (typeof raw.byWeight !== 'boolean' || typeof raw.byAmount !== 'boolean') return { error: 'Formas de venta inválidas' };
  if (raw.stockControl !== 'exact' && raw.stockControl !== 'approx' && raw.stockControl !== 'none') return { error: 'Control de stock inválido' };
  if (!Array.isArray(raw.portions)) return { error: 'Porciones inválidas' };
  if (raw.portions.length > MAX_PORTIONS) return { error: `Como máximo ${MAX_PORTIONS} porciones` };
  const ids = new Set<string>();
  const names = new Set<string>();
  const portions: BulkPortion[] = [];
  for (const p of raw.portions) {
    const name = String(p.name ?? '').trim();
    const id = String(p.id ?? '').trim();
    if (!name) return { error: 'Cada porción necesita un nombre' };
    if (!id) return { error: `La porción "${name}" no tiene identificador` };
    if (ids.has(id)) return { error: 'Hay dos porciones con el mismo identificador' };
    if (names.has(name.toLowerCase())) return { error: `Hay dos porciones llamadas "${name}"` };
    if (!Number.isInteger(p.priceCents) || p.priceCents <= 0) return { error: `El precio de "${name}" debe ser mayor que cero` };
    if (!Number.isInteger(p.grams) || p.grams <= 0 || p.grams > MAX_PORTION_GRAMS) return { error: `El peso aproximado de "${name}" debe ser de 1 a ${MAX_PORTION_GRAMS} g` };
    if (p.pieces != null && (!Number.isInteger(p.pieces) || p.pieces <= 0)) return { error: `Las unidades de "${name}" deben ser un entero mayor que cero` };
    ids.add(id);
    names.add(name.toLowerCase());
    portions.push({ id, name, priceCents: p.priceCents, grams: p.grams, ...(p.pieces != null ? { pieces: p.pieces } : {}) });
  }
  if (raw.minAmountCents != null && (!Number.isInteger(raw.minAmountCents) || raw.minAmountCents < 0)) return { error: 'El monto mínimo no puede ser negativo' };
  if (!raw.byWeight && !raw.byAmount && portions.length === 0) return { error: 'Elige al menos una forma de venta: peso, monto o una porción' };
  const bulk: BulkSelling = { byWeight: raw.byWeight, byAmount: raw.byAmount, portions, stockControl: raw.stockControl };
  if (raw.minAmountCents) bulk.minAmountCents = raw.minAmountCents;
  return { bulk };
}

/** Una venta a granel ya calculada. */
export interface BulkSale {
  form: 'weight' | 'amount' | 'portion';
  quantity: number; // kg a vender (3 decimales): lo que va a la línea de venta
  totalCents: Cents; // lo que se cobra, exacto
  grams: number; // lo que hay que entregar, en gramos
  portionId?: string;
  count?: number; // porciones vendidas
  /** Texto para el vendedor: «S/ 2.00 de queso = 167 g». */
  text: string;
}

type Priced = Pick<Product, 'name' | 'priceCents' | 'unit' | 'bulk'>;

const gramsText = (g: number) => (g >= 1000 ? `${roundQty(g / 1000)} kg` : `${g} g`);

/** «750 g de Queso = S/ 12.00»: lo que se entrega por un peso. */
export function weightText(name: string, kg: number, totalCents: Cents): string {
  return `${gramsText(Math.round(kg * 1000))} de ${name} = ${formatPEN(totalCents)}`;
}

/** Gramos que corresponden a un monto, redondeados al gramo más cercano. */
export function gramsForAmount(amountCents: Cents, pricePerKgCents: Cents): number {
  return pricePerKgCents > 0 ? Math.round((amountCents * 1000) / pricePerKgCents) : 0;
}

function minAmountProblem(b: BulkSelling, totalCents: Cents): string | null {
  return b.minAmountCents && totalCents < b.minAmountCents ? `El monto mínimo de venta es ${formatPEN(b.minAmountCents)}` : null;
}

/** Venta por peso: cantidad en kg (hasta 3 decimales) y total al precio por kg. */
export function sellByWeight(p: Priced, kg: number): BulkSale | { error: string } {
  const b = bulkOf(p);
  if (!b || !b.byWeight) return { error: `"${p.name}" no se vende por peso` };
  const quantity = roundQty(kg);
  if (!(quantity > 0)) return { error: 'El peso debe ser mayor que cero' };
  const totalCents = Math.round(p.priceCents * quantity);
  const grams = Math.round(quantity * 1000);
  const min = minAmountProblem(b, totalCents);
  if (min) return { error: min };
  return { form: 'weight', quantity, totalCents, grams, text: weightText(productLabel(p), quantity, totalCents) };
}

/**
 * Venta por monto: la cantidad se calcula con el precio por kg (al gramo) y el total que se cobra es el monto
 * exacto, no el recalculado con la cantidad redondeada.
 */
export function sellByAmount(p: Priced, amountCents: Cents): BulkSale | { error: string } {
  const b = bulkOf(p);
  if (!b || !b.byAmount) return { error: `"${p.name}" no se vende por monto` };
  if (!Number.isInteger(amountCents) || amountCents <= 0) return { error: 'El monto debe ser mayor que cero' };
  if (!(p.priceCents > 0)) return { error: `"${p.name}" no tiene precio por kg` };
  const min = minAmountProblem(b, amountCents);
  if (min) return { error: min };
  const grams = gramsForAmount(amountCents, p.priceCents);
  if (grams < 1) return { error: `${formatPEN(amountCents)} no alcanza ni para un gramo de "${p.name}"` };
  return { form: 'amount', quantity: roundQty(grams / 1000), totalCents: amountCents, grams, text: `${formatPEN(amountCents)} de ${productLabel(p)} = ${gramsText(grams)}` };
}

/** Venta de una o varias porciones: precio por porción y peso aproximado (el que se descuenta del stock). */
export function sellByPortion(p: Priced, portionId: string, count = 1): BulkSale | { error: string } {
  const b = bulkOf(p);
  const portion = b?.portions.find((x) => x.id === portionId);
  if (!b || !portion) return { error: `"${p.name}" no tiene esa porción` };
  if (!Number.isInteger(count) || count < 1) return { error: 'La cantidad de porciones debe ser un entero desde 1' };
  const totalCents = portion.priceCents * count;
  const min = minAmountProblem(b, totalCents);
  if (min) return { error: min };
  const grams = portion.grams * count;
  const pieces = portion.pieces ? portion.pieces * count : 0;
  const approx = pieces ? ` ≈ ${pieces} ${pieces === 1 ? 'unidad' : 'unidades'}` : '';
  return {
    form: 'portion', quantity: roundQty(grams / 1000), totalCents, grams, portionId, count,
    text: `${count > 1 ? `${count} × ` : ''}${portion.name}${approx} de ${productLabel(p)} = ${formatPEN(totalCents)}`,
  };
}

/** Cuántos kg se descuentan del stock: nada sin control; lo pesado si es exacto; lo estimado si es aproximado. */
export function stockToDeduct(p: Pick<Product, 'unit' | 'bulk'>, sale: Pick<BulkSale, 'quantity'>): number {
  const b = bulkOf(p);
  if (!b || b.stockControl === 'none') return 0;
  return roundQty(sale.quantity);
}

/** El stock de este producto es una estimación que el conteo debe corregir (porciones o monto con control aproximado). */
export function stockIsEstimated(p: Pick<Product, 'unit' | 'bulk'>, form: BulkSale['form']): boolean {
  const b = bulkOf(p);
  return !!b && b.stockControl === 'approx' && form !== 'weight';
}

/** Lo que la Caja manda por cada línea a granel: el repositorio (y la base) recalculan cantidad y total con el catálogo. */
export interface BulkRef {
  form: BulkSale['form'];
  quantity?: number; // solo por peso (kg)
  amountCents?: Cents; // solo por monto
  portionId?: string; // solo por porción
  count?: number;
}

/** Recalcula una venta a granel desde su referencia: una sola puerta para la Caja, el carrito recuperado y los repositorios. */
export function sellFromRef(p: Priced, ref: BulkRef): BulkSale | { error: string } {
  if (ref.form === 'weight') return sellByWeight(p, ref.quantity ?? 0);
  if (ref.form === 'amount') return sellByAmount(p, ref.amountCents ?? 0);
  if (ref.form === 'portion') return sellByPortion(p, ref.portionId ?? '', ref.count ?? 1);
  return { error: 'Forma de venta inválida' };
}

/** La línea de venta no mueve stock: el producto se controla «sin control» (solo dinero). */
export function isStockFree(p: Pick<Product, 'unit' | 'bulk'>): boolean {
  return bulkOf(p)?.stockControl === 'none';
}
