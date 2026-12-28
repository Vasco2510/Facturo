import type { Cents } from './types';

/**
 * ¿Conviene la promoción del proveedor? (bloque 165). Dos formas comunes en bodega:
 * - «gratis»: llevando `buy` cajas se pagan `pay` («3 cajas al precio de 2»), se puede tomar varias veces;
 * - «descuento»: `pct` % comprando al menos `minCases` cajas («10 % comprando 20 cajas»).
 * Con la venta esperada por día (bloque 163) calcula cuántos días toma venderlo, cuánto podría vencer, el costo de
 * tener la plata parada (costo mensual del dinero, configurable) y el ahorro neto; da un veredicto y la cantidad que sí
 * conviene. Todo con el costo con IGV, como lo carga el dueño.
 */

export type DealKind = 'gratis' | 'descuento';

export interface SupplierDeal {
  kind: DealKind;
  /** gratis: cajas que se llevan por vez. */
  buy?: number;
  /** gratis: cajas que se pagan por vez. */
  pay?: number;
  /** descuento: porcentaje (1–90). */
  pct?: number;
  /** descuento: cajas mínimas. */
  minCases?: number;
}

export interface DealProduct {
  unitCostCents: Cents;
  priceCents: Cents;
  stock: number;
  /** Venta esperada por día (unidades). */
  perDay: number;
  /** Unidades por caja (1 si se compra suelto). */
  caseUnits: number;
  /** Días de vida desde que llega, si es perecible. */
  shelfLifeDays?: number;
}

export interface DealSettings {
  /** Costo mensual del dinero parado, en %. */
  monthlyCostPct: number;
  /** Días que normalmente cubre un pedido (lo que se compraría igual sin la promoción). */
  coverDays: number;
  /** Más que esto en días para venderlo = con cuidado. */
  maxDays: number;
}

export const DEFAULT_DEAL_SETTINGS: DealSettings = { monthlyCostPct: 2, coverDays: 7, maxDays: 30 };

export type DealVerdict = 'conviene' | 'cuidado' | 'no-conviene';

export const VERDICT_LABEL: Record<DealVerdict, string> = { conviene: 'Conviene', cuidado: 'Con cuidado', 'no-conviene': 'No conviene' };

export interface DealResult {
  /** Veces que se toma la promoción (gratis) o cajas compradas (descuento). */
  amount: number;
  units: number;
  /** Lo que se paga. */
  payCents: Cents;
  /** Lo que costarían esas unidades a precio normal. */
  normalCents: Cents;
  /** Ahorro bruto = normal − pagado. */
  savingCents: Cents;
  /** Días para vender lo que hay + lo que llega; null si no se vende. */
  daysToSell: number | null;
  /** Unidades que vencerían antes de venderse. */
  unitsAtRisk: number;
  riskCents: Cents;
  /** Costo de la plata parada más allá de un pedido normal. */
  holdingCents: Cents;
  /** Ahorro − riesgo − plata parada. */
  netCents: Cents;
  /** Ganancia de más en lo que sí se vende, por comprarlo más barato. */
  extraProfitCents: Cents;
  verdict: DealVerdict;
  reasons: string[];
}

export function dealProblem(d: SupplierDeal): string | null {
  if (d.kind === 'gratis') {
    if (!Number.isInteger(d.buy) || d.buy! < 2 || d.buy! > 100) return 'Las cajas que se llevan deben ser un entero de 2 a 100';
    if (!Number.isInteger(d.pay) || d.pay! < 1 || d.pay! >= d.buy!) return 'Las cajas que se pagan deben ser menos que las que se llevan';
    return null;
  }
  if (!(typeof d.pct === 'number' && d.pct > 0 && d.pct <= 90)) return 'El descuento va de 1 % a 90 %';
  if (!Number.isInteger(d.minCases) || d.minCases! < 1 || d.minCases! > 1000) return 'Las cajas mínimas deben ser un entero de 1 a 1000';
  return null;
}

/** Evalúa tomar la promoción `amount` veces (gratis) o comprar `amount` cajas (descuento). */
export function evaluateDeal(deal: SupplierDeal, p: DealProduct, amount: number, s: DealSettings = DEFAULT_DEAL_SETTINGS): DealResult {
  const caseUnits = Math.max(1, p.caseUnits);
  const cases = deal.kind === 'gratis' ? amount * deal.buy! : amount;
  const paidCases = deal.kind === 'gratis' ? amount * deal.pay! : amount;
  const units = cases * caseUnits;
  const normalCents = Math.round(units * p.unitCostCents);
  const payCents = deal.kind === 'gratis' ? Math.round(paidCases * caseUnits * p.unitCostCents) : Math.round(normalCents * (1 - deal.pct! / 100));
  const savingCents = normalCents - payCents;
  const effUnit = units ? payCents / units : p.unitCostCents;
  const stock = Math.max(0, p.stock);
  const reasons: string[] = [];

  const daysToSell = p.perDay > 0 ? Math.ceil((stock + units) / p.perDay) : null;
  // Vencimiento: lo que llega se vende después de lo que hay (FEFO); cabe lo que se vende antes de vencer.
  let unitsAtRisk = 0;
  if (p.shelfLifeDays && units > 0) {
    const sellable = p.perDay > 0 ? Math.max(0, p.perDay * p.shelfLifeDays - stock) : 0;
    unitsAtRisk = Math.max(0, Math.ceil(units - sellable));
  }
  const riskCents = Math.round(unitsAtRisk * effUnit);
  // Plata parada: lo pagado se recupera parejo mientras se vende; lo que pasa de un pedido normal cuesta.
  const extraDays = daysToSell == null ? 0 : Math.max(0, daysToSell - s.coverDays);
  const holdingCents = daysToSell == null ? payCents : Math.round(((payCents * extraDays) / 2 / 30) * (s.monthlyCostPct / 100));
  const netCents = savingCents - riskCents - holdingCents;
  const extraProfitCents = Math.round((units - unitsAtRisk) * (p.unitCostCents - effUnit));

  let verdict: DealVerdict;
  if (daysToSell == null) {
    verdict = 'no-conviene';
    reasons.push('No se vende: la plata queda parada.');
  } else if (netCents <= 0) {
    verdict = 'no-conviene';
    reasons.push(unitsAtRisk > 0 ? `Vencerían ${unitsAtRisk} unidades: se pierde más de lo que se ahorra.` : 'La plata parada cuesta más que el ahorro.');
  } else if (unitsAtRisk > 0 || daysToSell > s.maxDays) {
    verdict = 'cuidado';
    if (unitsAtRisk > 0) reasons.push(`Podrían vencer ${unitsAtRisk} unidades.`);
    if (daysToSell > s.maxDays) reasons.push(`Toma ${daysToSell} días venderlo (más de ${s.maxDays}).`);
  } else {
    verdict = 'conviene';
    reasons.push(`Se vende en ${daysToSell} días y ahorra más de lo que cuesta guardarlo.`);
  }
  return { amount, units, payCents, normalCents, savingCents, daysToSell, unitsAtRisk, riskCents, holdingCents, netCents, extraProfitCents, verdict, reasons };
}

export const MAX_DEAL_AMOUNT = 50;

/**
 * La cantidad que sí conviene: la de mayor ahorro neto con veredicto «Conviene» (para el descuento, desde las cajas
 * mínimas). null si ninguna conviene.
 */
export function bestDealAmount(deal: SupplierDeal, p: DealProduct, s: DealSettings = DEFAULT_DEAL_SETTINGS): DealResult | null {
  const from = deal.kind === 'gratis' ? 1 : deal.minCases!;
  const to = deal.kind === 'gratis' ? MAX_DEAL_AMOUNT : Math.max(from, from + MAX_DEAL_AMOUNT);
  let best: DealResult | null = null;
  for (let a = from; a <= to; a++) {
    const r = evaluateDeal(deal, p, a, s);
    if (r.verdict === 'conviene' && (!best || r.netCents > best.netCents)) best = r;
    if (r.daysToSell != null && r.daysToSell > s.maxDays) break; // más ya no puede convenir
  }
  return best;
}

/** Texto de la promoción: «3 cajas al precio de 2» / «10 % comprando 20 cajas». */
export function dealLabel(d: SupplierDeal): string {
  return d.kind === 'gratis' ? `${d.buy} cajas al precio de ${d.pay}` : `${d.pct} % comprando ${d.minCases} ${d.minCases === 1 ? 'caja' : 'cajas'}`;
}
