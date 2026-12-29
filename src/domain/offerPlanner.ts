import { productCost } from './margin';
import { formatPEN } from './money';
import { productLabel } from './productProfile';
import type { PromotionInput } from './promotions';
import { basketPairs, rotationText, SLOW_COVER_DAYS, windowSales, type Rotation } from './rotation';
import type { Cents, Product, Sale } from './types';
import type { WholesaleTier } from './wholesale';
import type { ComboItem } from './combos';

/**
 * Planificación de ofertas (bloque 243). Toma los productos con mucho stock o poca rotación y propone ofertas que
 * respetan un margen mínimo sobre el precio efectivo:
 *
 * - «mayor»: lleva N a S/ X c/u (un escalón de precio por mayor; N = unidades de la caja si es chica, si no 3).
 * - «nforx»: N por S/ X (promoción por 14 días).
 * - «nxm»: 3×2 o 4×3, solo si el margen alcanza.
 * - «combo»: con el producto que más se lleva junto (o el más vendido), el descuento sale del margen del lento.
 *
 * El efecto esperado usa una elasticidad simple (por cada 1 % de descuento las ventas suben `elasticity` %, más un
 * empuje por visibilidad de la oferta) y se dice como estimación. Aplicar = crear la promoción, el escalón o el combo
 * con los métodos que ya existen; nunca se toca el stock ni el precio normal.
 */

export type OfferKind = 'mayor' | 'nforx' | 'nxm' | 'combo';

export interface OfferConfig {
  /** Margen que debe quedar sobre el precio efectivo de la oferta: %. */
  keepMarginPct: number;
  /** Descuento máximo que se propone: %. */
  maxDiscountPct: number;
  /** Días de stock desde los que un producto es candidato. */
  minCoverDays: number;
  /** Por cada 1 % de descuento, las ventas suben esto en % (bienes de consumo: 1.5 a 2.5). */
  elasticity: number;
  /** Empuje por tener una oferta visible (cartel, caja): %. */
  visibilityPct: number;
  /** Días que dura la promoción propuesta. */
  promoDays: number;
}

export const DEFAULT_OFFERS: OfferConfig = { keepMarginPct: 8, maxDiscountPct: 25, minCoverDays: SLOW_COVER_DAYS, elasticity: 2, visibilityPct: 10, promoDays: 14 };

export type OfferApply =
  | { type: 'mayor'; productId: string; tier: WholesaleTier }
  | { type: 'promocion'; input: PromotionInput }
  | { type: 'combo'; name: string; items: ComboItem[]; priceCents: Cents; category: string };

export interface OfferEffect {
  perDayBefore: number;
  perDayAfter: number;
  coverBefore: number | null;
  coverAfter: number | null;
  /** Plata parada en el stock (a costo). */
  stockValueCents: Cents;
  /** Ganancia por unidad con la oferta (sobre el precio efectivo). */
  unitProfitCents: Cents;
}

export interface OfferProposal {
  id: string;
  kind: OfferKind;
  productId: string;
  title: string;
  discountPct: number;
  /** Precio efectivo por unidad con la oferta. */
  effectiveCents: Cents;
  marginAfter: number;
  effect: OfferEffect;
  why: string[];
  apply: OfferApply;
  /** Producto del combo (solo combos). */
  partnerId?: string;
}

export interface OfferCandidate {
  productId: string;
  name: string;
  stock: number;
  costCents: Cents;
  priceCents: Cents;
  marginPct: number;
  rotation: Rotation;
  /** Por qué es candidato: «stock para 120 días», «sin ventas en 30 días», «pasa su stock máximo». */
  reasons: string[];
  /** Más alto = más urgente (plata parada × lentitud). */
  score: number;
  proposals: OfferProposal[];
  /** Si no se pudo proponer nada (margen sin espacio). */
  blocked?: string;
}

export interface OfferPlan {
  candidates: OfferCandidate[];
  /** Plata parada en los candidatos (a costo). */
  stockValueCents: Cents;
  /** Productos lentos sin costo: no se puede calcular una oferta segura. */
  noCost: { productId: string; name: string }[];
}

const pct1 = (n: number) => Math.round(n * 10) / 10;
const marginOf = (price: number, cost: number) => (price > 0 ? pct1(((price - cost) / price) * 100) : 0);
/** Precio unitario mínimo para que quede el margen pedido. */
export const minEffectivePrice = (cost: Cents, keepPct: number): Cents => Math.ceil(cost / (1 - keepPct / 100));
/** Baja a múltiplos de 10 céntimos sin cruzar el mínimo (si cruza, sube al múltiplo siguiente). */
const tidy = (cents: number, min: number) => Math.max(Math.ceil(min / 10) * 10, Math.floor(cents / 10) * 10);

export function offerProblem(c: OfferConfig): string | null {
  if (!(c.keepMarginPct >= 0 && c.keepMarginPct < 60)) return 'El margen que debe quedar va de 0 % a 60 %';
  if (!(c.maxDiscountPct > 0 && c.maxDiscountPct <= 50)) return 'El descuento máximo va de 1 % a 50 %';
  if (!(c.minCoverDays >= 7 && c.minCoverDays <= 365)) return 'Los días de stock van de 7 a 365';
  if (!(c.promoDays >= 1 && c.promoDays <= 90)) return 'La promoción dura de 1 a 90 días';
  return null;
}

function effectOf(r: Rotation, stock: number, cost: Cents, discountPct: number, effective: Cents, cfg: OfferConfig): OfferEffect {
  const lift = 1 + (cfg.elasticity * discountPct + cfg.visibilityPct) / 100;
  const after = Math.round(r.perDay * lift * 1000) / 1000;
  return {
    perDayBefore: r.perDay,
    perDayAfter: after,
    coverBefore: r.coverDays,
    coverAfter: after > 0 ? Math.round(stock / after) : null,
    stockValueCents: Math.max(0, Math.round(stock * cost)),
    unitProfitCents: effective - cost,
  };
}

function effectText(e: OfferEffect): string {
  if (e.perDayBefore <= 0) return 'Efecto: sin ventas recientes no se puede estimar; la oferta le da visibilidad. Revisa en 7 días.';
  return `Efecto estimado: de ${e.perDayBefore} a ${e.perDayAfter} und/día; el stock pasa de ${e.coverBefore} a ${e.coverAfter} días.`;
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export interface PlanOffersInput {
  sales: readonly Sale[];
  rotations: Map<string, Rotation>;
  now: Date;
  /** Día local de hoy (AAAA-MM-DD) para las fechas de la promoción. */
  today: string;
  config?: OfferConfig;
  /** Productos que ya tienen una promoción vigente (no se les propone otra). */
  withPromotion?: ReadonlySet<string>;
}

/** Propuestas para un producto candidato (ya sabido su costo, precio y rotación). */
export function proposalsFor(p: Product, cost: Cents, r: Rotation, products: Product[], partnerOf: (id: string) => Partner | null, input: PlanOffersInput): { proposals: OfferProposal[]; blocked?: string } {
  const cfg = input.config ?? DEFAULT_OFFERS;
  const price = p.priceCents;
  const minEff = minEffectivePrice(cost, cfg.keepMarginPct);
  const room = Math.min(cfg.maxDiscountPct, pct1((1 - minEff / price) * 100));
  if (room < 3) return { proposals: [], blocked: `Margen sin espacio: con costo ${formatPEN(cost)} y precio ${formatPEN(price)} solo cabe ${Math.max(0, room)} % de descuento (hay que dejar ${cfg.keepMarginPct} %). Mejor negocia el costo o devuelve al proveedor.` };
  const out: OfferProposal[] = [];
  const name = productLabel(p);
  const head = `${name}: ${rotationText(r, p.unit)}, ${p.stock} en stock (${formatPEN(Math.round(p.stock * cost))} a costo).`;
  const until = addDays(input.today, cfg.promoDays - 1);

  // 1) Por mayor: N = unidades de la caja si es chica (2–12), si no 3. Descuento moderado (la mitad del espacio, ≤ 10 %).
  if (p.unit === 'und' && !(p.wholesale?.length)) {
    const n = p.caseUnits && p.caseUnits >= 2 && p.caseUnits <= 12 ? p.caseUnits : 3;
    const d = Math.min(10, room / 2);
    const each = tidy(price * (1 - d / 100), minEff);
    if (each < price) {
      const disc = pct1((1 - each / price) * 100);
      const effect = effectOf(r, p.stock, cost, disc, each, cfg);
      out.push({
        id: `${p.id}:mayor`,
        kind: 'mayor',
        productId: p.id,
        title: `Lleva ${n} a ${formatPEN(each)} c/u`,
        discountPct: disc,
        effectiveCents: each,
        marginAfter: marginOf(each, cost),
        effect,
        why: [head, `Precio por mayor desde ${n}: −${disc} % por unidad, deja ${marginOf(each, cost)} % de margen (mínimo ${cfg.keepMarginPct} %).`, effectText(effect)],
        apply: { type: 'mayor', productId: p.id, tier: { minQty: n, priceCents: each } },
      });
    }
  }

  if (p.unit === 'und' && !input.withPromotion?.has(p.id)) {
    // 2) N×M si alcanza: 3×2 (33.3 %) o 4×3 (25 %).
    const nxm = [
      { n: 3, m: 2 },
      { n: 4, m: 3 },
    ].find((o) => (1 - o.m / o.n) * 100 <= room);
    if (nxm) {
      const disc = pct1((1 - nxm.m / nxm.n) * 100);
      const eff = Math.round((price * nxm.m) / nxm.n);
      const effect = effectOf(r, p.stock, cost, disc, eff, cfg);
      out.push({
        id: `${p.id}:nxm`,
        kind: 'nxm',
        productId: p.id,
        title: `${nxm.n}×${nxm.m} (lleva ${nxm.n}, paga ${nxm.m})`,
        discountPct: disc,
        effectiveCents: eff,
        marginAfter: marginOf(eff, cost),
        effect,
        why: [head, `${nxm.n}×${nxm.m}: cada unidad sale a ${formatPEN(eff)} (−${disc} %), margen ${marginOf(eff, cost)} %; mueve de a ${nxm.n} unidades. Hasta el ${until}.`, effectText(effect)],
        apply: { type: 'promocion', input: { productId: p.id, kind: 'nxm', n: nxm.n, m: nxm.m, from: input.today, to: until, active: true } },
      });
    }
    // 3) N por S/ X: 2 unidades con un descuento de hasta 15 %, el precio del grupo en múltiplos de 10 céntimos.
    const d = Math.min(15, room);
    const group = tidy(2 * price * (1 - d / 100), 2 * minEff);
    if (group < 2 * price) {
      const eff = Math.round(group / 2);
      const disc = pct1((1 - group / (2 * price)) * 100);
      const effect = effectOf(r, p.stock, cost, disc, eff, cfg);
      out.push({
        id: `${p.id}:nforx`,
        kind: 'nforx',
        productId: p.id,
        title: `2 por ${formatPEN(group)}`,
        discountPct: disc,
        effectiveCents: eff,
        marginAfter: marginOf(eff, cost),
        effect,
        why: [head, `2 por ${formatPEN(group)} en vez de ${formatPEN(2 * price)} (−${disc} %), margen ${marginOf(eff, cost)} %. Fácil de anunciar. Hasta el ${until}.`, effectText(effect)],
        apply: { type: 'promocion', input: { productId: p.id, kind: 'nforx', n: 2, priceCents: group, from: input.today, to: until, active: true } },
      });
    }
  }

  // 4) Combo con el que más se lleva junto (o el más vendido que rote bien).
  const found = partnerOf(p.id);
  const partner = found?.product;
  if (found && partner && !p.combo?.length && p.unit === 'und') {
    const pc = productCost(partner, products);
    if (pc != null && pc > 0 && partner.priceCents > 0) {
      const full = price + partner.priceCents;
      const minCombo = Math.ceil((cost + pc) / (1 - cfg.keepMarginPct / 100));
      // El descuento sale del margen del lento: como mucho su espacio, y no más del 15 % del combo.
      const disc = Math.min(Math.round((price * room) / 100), Math.round(full * 0.15));
      const comboPrice = tidy(full - disc, minCombo);
      if (comboPrice < full) {
        const discPct = pct1((1 - comboPrice / full) * 100);
        const effect = effectOf(r, p.stock, cost, discPct, comboPrice - partner.priceCents, cfg);
        const pname = productLabel(partner);
        out.push({
          id: `${p.id}:combo:${partner.id}`,
          kind: 'combo',
          productId: p.id,
          partnerId: partner.id,
          title: `Combo con ${pname}: ${formatPEN(comboPrice)}`,
          discountPct: discPct,
          effectiveCents: comboPrice - partner.priceCents,
          marginAfter: marginOf(comboPrice, cost + pc),
          effect,
          why: [
            head,
            `${pname} ${found.together > 0 ? `se llevó junto ${found.together} ${found.together === 1 ? 'vez' : 'veces'} en 30 días` : 'es de lo que más se vende y lo arrastra'}; juntos cuestan ${formatPEN(full)} y el combo ${formatPEN(comboPrice)} (−${discPct} %), margen del combo ${marginOf(comboPrice, cost + pc)} %.`,
            effectText(effect),
          ],
          apply: { type: 'combo', name: `Combo ${p.name} + ${partner.name}`.slice(0, 80), items: [{ productId: p.id, quantity: 1 }, { productId: partner.id, quantity: 1 }], priceCents: comboPrice, category: 'Combos' },
        });
      }
    }
  }
  return { proposals: out.sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind)) };
}

/** El combo y el por mayor primero (no regalan tanto), luego 2 por X y al final el N×M. */
const kindOrder = (k: OfferKind) => ({ combo: 0, mayor: 1, nforx: 2, nxm: 3 })[k];

/** El producto que acompaña al lento en el combo y cuántas veces se llevaron juntos (0 = el que más se vende). */
export interface Partner {
  product: Product;
  together: number;
}

/** Por qué un producto es candidato, o null si no lo es. */
export function candidateReasons(p: Product, r: Rotation, cfg: OfferConfig): string[] | null {
  if (!p.active || p.stock <= 0 || p.priceCents <= 0) return null;
  const reasons: string[] = [];
  if (r.speed === 'sin-ventas') reasons.push(`sin ventas en 30 días con ${p.stock} en stock`);
  else if (r.coverDays != null && r.coverDays >= cfg.minCoverDays) reasons.push(`stock para ${r.coverDays} días`);
  if (p.maxStock && p.stock > p.maxStock) reasons.push(`pasa su stock máximo (${p.stock} de ${p.maxStock})`);
  if (p.perishable && p.shelfLifeDays && r.coverDays != null && r.coverDays > p.shelfLifeDays) reasons.push(`perecible: el stock dura más (${r.coverDays} días) que su vida útil (${p.shelfLifeDays})`);
  return reasons.length ? reasons : null;
}

export function planOffers(products: Product[], input: PlanOffersInput): OfferPlan {
  const cfg = input.config ?? DEFAULT_OFFERS;
  const pairs = basketPairs(windowSales(input.sales, input.now));
  const byId = new Map(products.map((p) => [p.id, p]));
  // Productos que arrastran: rotan normal o rápido, con stock y precio; los más vendidos primero.
  const movers = products
    .filter((p) => p.active && p.priceCents > 0 && p.stock > 0 && !p.combo?.length)
    .map((p) => ({ p, r: input.rotations.get(p.id) }))
    .filter((x) => x.r && (x.r.speed === 'rapida' || x.r.speed === 'normal'))
    .sort((a, b) => b.r!.tickets - a.r!.tickets || b.r!.perDay - a.r!.perDay);
  const partnerOf = (id: string): Partner | null => {
    let best: { p: Product; n: number } | null = null;
    for (const [k, n] of pairs) {
      const [a, b] = k.split('|');
      const other = a === id ? b : b === id ? a : null;
      if (!other) continue;
      const op = byId.get(other);
      const or = input.rotations.get(other);
      if (!op || !op.active || op.stock <= 0 || op.priceCents <= 0 || op.combo?.length || !or || or.speed === 'lenta' || or.speed === 'sin-ventas') continue;
      if (!best || n > best.n) best = { p: op, n };
    }
    if (best) return { product: best.p, together: best.n };
    const same = movers.find((m) => m.p.id !== id && m.p.category && m.p.category === byId.get(id)?.category);
    const top = (same ?? movers.find((m) => m.p.id !== id))?.p;
    return top ? { product: top, together: 0 } : null;
  };

  const candidates: OfferCandidate[] = [];
  const noCost: OfferPlan['noCost'] = [];
  for (const p of products) {
    const r = input.rotations.get(p.id);
    if (!r || p.combo?.length) continue;
    const reasons = candidateReasons(p, r, cfg);
    if (!reasons) continue;
    const cost = productCost(p, products);
    if (cost == null || cost <= 0) {
      noCost.push({ productId: p.id, name: productLabel(p) });
      continue;
    }
    const slowness = r.speed === 'sin-ventas' ? 3 : Math.min(3, (r.coverDays ?? 0) / cfg.minCoverDays);
    const value = p.stock * cost;
    const { proposals, blocked } = proposalsFor(p, cost, r, products, partnerOf, input);
    candidates.push({
      productId: p.id,
      name: productLabel(p),
      stock: p.stock,
      costCents: cost,
      priceCents: p.priceCents,
      marginPct: marginOf(p.priceCents, cost),
      rotation: r,
      reasons,
      score: Math.round(value * slowness),
      proposals,
      ...(blocked ? { blocked } : {}),
    });
  }
  candidates.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'es'));
  noCost.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return { candidates, stockValueCents: Math.round(candidates.reduce((s, c) => s + c.stock * c.costCents, 0)), noCost };
}

export const OFFER_KIND_LABEL: Record<OfferKind, string> = { mayor: 'Por mayor', nforx: 'N por S/', nxm: 'N×M', combo: 'Combo' };

export const OFFERS_STORAGE_KEY = 'pos-app/offer-planner';

export function normalizeOffers(raw: unknown): OfferConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_OFFERS;
  const num = (k: keyof OfferConfig) => (typeof r[k] === 'number' && Number.isFinite(r[k]) ? (r[k] as number) : d[k]);
  const cfg: OfferConfig = {
    keepMarginPct: num('keepMarginPct'),
    maxDiscountPct: num('maxDiscountPct'),
    minCoverDays: num('minCoverDays'),
    elasticity: Math.min(5, Math.max(0, num('elasticity'))),
    visibilityPct: Math.min(50, Math.max(0, num('visibilityPct'))),
    promoDays: num('promoDays'),
  };
  return offerProblem(cfg) ? { ...d } : cfg;
}
