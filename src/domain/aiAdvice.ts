/**
 * Capa de IA configurable (bloque 168): el asistente que explica y prioriza. Sirve de base a la recomendación de la
 * semana (169) y a las demás pantallas de la Etapa K.
 *
 * Reglas fijas:
 * - Los números salen siempre de las funciones del dominio: el resumen (`AdviceSummary`) son «hechos» armados aquí con
 *   sus cifras. La IA solo elige cuáles importan más, en qué orden, y explica el porqué con palabras; si su explicación
 *   trae una cifra que no está en el hecho, se descarta y queda la de las reglas.
 * - Al proveedor viaja solo ese resumen: nombres de productos y proveedores con cantidades y montos de la tienda; nada
 *   de clientes (nombres, documentos, teléfonos) ni de ventas una por una.
 * - La respuesta se valida (`checkAdvice`); si no sirve, o no hay internet, o se pasó el tope del mes, se usa «Sin IA»
 *   (`rulesAdvice`) y se avisa.
 * - La IA nunca cambia nada: cada consejo apunta a la pantalla donde la persona decide (`screen`).
 */
import { ADVICE_PROMPT, MAX_ADVICE_CHARS, MAX_ADVICE_ITEMS } from '../../supabase/functions/ai-proxy/logic';
import { expiringLots } from './expiry';
import { formatPEN } from './money';
import { overstockList, DEFAULT_OVERSTOCK_DAYS } from './overstock';
import { projectSales, runningOut } from './projection';
import type { Promotion } from './promotions';
import type { Supplier } from './suppliers';
import type { Product, Sale, StockMovement } from './types';
import { weeklyOrder } from './weeklyOrder';

export type FactKind = 'agotarse' | 'pedido' | 'vencido' | 'por_vencer' | 'sobrestock';

/** Pantalla del Almacén donde se actúa sobre el hecho. */
export type AdviceScreen = 'semana' | 'inventario' | 'ofertas';

export interface AdviceFact {
  /** Id corto y estable dentro del resumen («f1», «f2»…): es lo único que la IA devuelve para señalarlo. */
  id: string;
  kind: FactKind;
  productId?: string;
  /** El hecho con sus cifras, armado por las reglas («Yogurt 1 L: quedan 3, se acaba en 2 días»). */
  text: string;
  /** Porqué por defecto (el de «Sin IA»). */
  why: string;
  /** Importancia según las reglas (más = antes). */
  score: number;
  screen: AdviceScreen;
}

export interface AdviceSummary {
  today: string;
  facts: AdviceFact[];
}

export const ADVICE_MAX_FACTS = 24;
export const ADVICE_MAX_ITEMS = MAX_ADVICE_ITEMS;
export const ADVICE_WHY_MAX = 240;

export const FACT_LABEL: Record<FactKind, string> = {
  agotarse: 'Se acaba',
  pedido: 'Pedido',
  vencido: 'Vencido',
  por_vencer: 'Por vencer',
  sobrestock: 'Sobrestock',
};

const qtyText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, '').replace(/\.$/, ''));
const daysText = (n: number) => (n === 1 ? '1 día' : `${n} días`);

export interface AlmacenSummaryInput {
  products: Product[];
  sales: Sale[];
  /** Del más antiguo al más nuevo. */
  movements: StockMovement[];
  suppliers: Supplier[];
  promotions: Promotion[];
  today: string;
  dayOf?: (iso: string) => string;
}

/**
 * Arma los hechos del Almacén con las mismas funciones de sus pantallas: lo que se acaba en 7 días, lotes vencidos y por
 * vencer en 15, sobrestock y el pedido de la semana por proveedor. Se queda con los más importantes (`ADVICE_MAX_FACTS`).
 * Las ventas solo se usan para la proyección: el cliente de cada venta nunca entra al resumen.
 */
export function almacenSummary(input: AlmacenSummaryInput): AdviceSummary {
  const { products, sales, today, dayOf } = input;
  const proj = projectSales({ sales, products, today, ...(dayOf ? { dayOf } : {}) });
  const name = new Map(products.map((p) => [p.id, p.name]));
  const facts: Omit<AdviceFact, 'id'>[] = [];

  for (const r of runningOut(proj, 7)) {
    const p = products.find((x) => x.id === r.productId);
    if (!p || r.daysToStockout == null) continue;
    facts.push({
      kind: 'agotarse', productId: p.id, screen: 'semana', score: 90 - r.daysToStockout * 5,
      text: r.daysToStockout === 0
        ? `${p.name}: sin stock y se vende ${qtyText(r.perDay)} por día`
        : `${p.name}: quedan ${qtyText(p.stock)} y se acaba en ${daysText(r.daysToStockout)}`,
      why: 'Si se acaba, se pierden ventas: conviene pedirlo ya.',
    });
  }

  for (const l of expiringLots(products, input.movements, today, 15)) {
    const value = l.valueCents != null ? ` (${formatPEN(l.valueCents)} a costo)` : '';
    if (l.daysLeft < 0) {
      facts.push({
        kind: 'vencido', productId: l.productId, screen: 'inventario', score: 100,
        text: `${l.name}: ${qtyText(l.remainingQty)} vencidos desde el ${l.expiresOn}${value}`,
        why: 'Lo vencido no se puede vender: hay que retirarlo del estante.',
      });
    } else {
      facts.push({
        kind: 'por_vencer', productId: l.productId, screen: 'ofertas', score: 80 - l.daysLeft * 2,
        text: `${l.name}: ${qtyText(l.remainingQty)} vencen en ${daysText(l.daysLeft)}${value}`,
        why: 'Una oferta ahora lo vende antes de que venza.',
      });
    }
  }

  for (const r of overstockList(products, proj, input.promotions, today, DEFAULT_OVERSTOCK_DAYS).slice(0, 8)) {
    if (r.onOffer) continue;
    const value = r.valueCents != null ? ` (${formatPEN(r.valueCents)} a costo)` : '';
    facts.push({
      kind: 'sobrestock', productId: r.productId, screen: 'ofertas', score: 40 + Math.min(20, Math.round((r.valueCents ?? 0) / 1000)),
      text: r.coverDays == null
        ? `${r.name}: ${qtyText(r.stock)} en stock sin ventas en las últimas semanas${value}`
        : `${r.name}: ${qtyText(r.stock)} en stock alcanzan para ${daysText(r.coverDays)}${value}`,
      why: 'Es plata parada: una oferta o un combo la mueve.',
    });
  }

  const plan = weeklyOrder({ products, suppliers: input.suppliers, movements: input.movements, sales, today, ...(dayOf ? { dayOf } : {}), projections: proj });
  for (const o of plan.orders) {
    if (!o.lines.length) continue;
    const who = o.supplier?.name ?? 'productos sin proveedor';
    const first = o.lines.slice(0, 3).map((l) => name.get(l.productId) ?? l.name).join(', ');
    const cost = o.costCents > 0 ? `, ${formatPEN(o.costCents)}` : '';
    facts.push({
      kind: 'pedido', screen: 'semana', score: 60 + Math.min(20, o.lines.length),
      text: `Pedido a ${who}: ${o.lines.length} ${o.lines.length === 1 ? 'producto' : 'productos'}${cost} (${first}${o.lines.length > 3 ? '…' : ''})`,
      why: 'Lo que se vende esta semana pide reponerse antes de que se acabe.',
    });
  }

  const top = facts.map((f, i) => ({ f, i })).sort((a, b) => b.f.score - a.f.score || a.i - b.i).slice(0, ADVICE_MAX_FACTS);
  return { today, facts: top.map(({ f }, k) => ({ id: `f${k + 1}`, ...f })) };
}

/** Lo que se manda a la IA: el resumen en texto, sin ids de productos ni nada más. */
export function summaryPrompt(summary: AdviceSummary): string {
  const head = `Hoy es ${summary.today}. Hechos del almacén de la bodega (id | tipo | hecho):`;
  const out = [head];
  let size = head.length;
  for (const f of summary.facts) {
    const line = `${f.id} | ${FACT_LABEL[f.kind]} | ${f.text}`;
    if (size + line.length + 1 > MAX_ADVICE_CHARS) break; // el servidor no acepta más
    out.push(line);
    size += line.length + 1;
  }
  return out.join('\n');
}

/** La misma instrucción que usa la función `ai-proxy` (tarea «consejo»); los proveedores directos la mandan igual. */
export { ADVICE_PROMPT };

export interface AdviceItem {
  fact: AdviceFact;
  why: string;
  /** `ia` si la IA dio el porqué; `reglas` si es el de siempre. */
  whySource: 'ia' | 'reglas';
}

const numbersIn = (s: string) => s.match(/\d+(?:[.,]\d+)?/g) ?? [];

/**
 * Valida la respuesta de la IA contra el resumen. Devuelve null si no tiene la forma pedida o no señala ningún hecho
 * conocido. Los ids desconocidos o repetidos se ignoran; un porqué vacío, muy largo o con cifras que no están en el
 * hecho se cambia por el de las reglas.
 */
export function checkAdvice(raw: unknown, summary: AdviceSummary): AdviceItem[] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const list = (raw as { consejos?: unknown }).consejos;
  if (!Array.isArray(list)) return null;
  const byId = new Map(summary.facts.map((f) => [f.id, f]));
  const seen = new Set<string>();
  const out: AdviceItem[] = [];
  for (const x of list) {
    if (out.length >= ADVICE_MAX_ITEMS) break;
    if (!x || typeof x !== 'object') continue;
    const id = (x as { id?: unknown }).id;
    if (typeof id !== 'string' || seen.has(id)) continue;
    const fact = byId.get(id);
    if (!fact) continue;
    seen.add(id);
    const said = (x as { porque?: unknown }).porque;
    const why = typeof said === 'string' ? said.replace(/\s+/g, ' ').trim() : '';
    const allowed = new Set(numbersIn(fact.text));
    const ok = why.length >= 8 && why.length <= ADVICE_WHY_MAX && numbersIn(why).every((n) => allowed.has(n));
    out.push(ok ? { fact, why, whySource: 'ia' } : { fact, why: fact.why, whySource: 'reglas' });
  }
  return out.length ? out : null;
}

/** «Sin IA»: los hechos más importantes según las reglas, con su porqué de siempre. */
export function rulesAdvice(summary: AdviceSummary): AdviceItem[] {
  return [...summary.facts]
    .sort((a, b) => b.score - a.score)
    .slice(0, ADVICE_MAX_ITEMS)
    .map((fact) => ({ fact, why: fact.why, whySource: 'reglas' as const }));
}

// ───────────── Proveedores, tope y respaldo ─────────────

/** Por qué no se pudo usar la IA. */
export type AdviceFailure = 'sin_internet' | 'tope' | 'sin_clave' | 'sesion' | 'invalida' | 'error';

export class AdviceError extends Error {
  constructor(public readonly kind: AdviceFailure, message: string) {
    super(message);
    this.name = 'AdviceError';
  }
}

export interface AdviceAnswer {
  /** El JSON tal como vino (sin validar). */
  json: unknown;
  /** Tokens usados, si el proveedor los dice (para estimar el gasto). */
  tokensIn?: number;
  tokensOut?: number;
}

export interface AdviceProvider {
  readonly label: string;
  /** Precio en dólares por millón de tokens (entrada, salida), para el tope de gasto; 0 = gratis o lo cuenta el servidor. */
  readonly pricePerMTok: { input: number; output: number };
  advise(system: string, prompt: string): Promise<AdviceAnswer>;
}

/** Uso del mes en este equipo (contador de consultas y gasto estimado). */
export interface AdviceUsage {
  /** AAAA-MM de Lima. */
  month: string;
  queries: number;
  /** Gasto estimado en micro dólares (enteros: sin errores de redondeo). */
  spentMicroUsd: number;
}

export interface AdviceBudget {
  /** Tope de gasto del mes en dólares (0 = sin gasto: solo proveedores gratis). */
  monthlyCapUsd: number;
  /** Tope de consultas del mes. */
  maxQueries: number;
}

export const DEFAULT_ADVICE_BUDGET: AdviceBudget = { monthlyCapUsd: 1, maxQueries: 200 };

export function usageFor(usage: AdviceUsage | null | undefined, month: string): AdviceUsage {
  return usage && usage.month === month ? usage : { month, queries: 0, spentMicroUsd: 0 };
}

/** ¿Queda para otra consulta? Devuelve el motivo si no. */
export function budgetProblem(usage: AdviceUsage, budget: AdviceBudget): string | null {
  if (usage.queries >= budget.maxQueries) return `Se llegó al tope de ${budget.maxQueries} consultas de IA este mes`;
  // Con tope 0 solo pasan los proveedores gratis (los que no suman gasto).
  if (usage.spentMicroUsd > 0 && usage.spentMicroUsd >= Math.round(budget.monthlyCapUsd * 1_000_000)) {
    return `Se llegó al tope de gasto de US$ ${budget.monthlyCapUsd.toFixed(2)} este mes`;
  }
  return null;
}

/** Gasto estimado de una respuesta, en micro dólares. */
export function answerCostMicroUsd(answer: AdviceAnswer, price: AdviceProvider['pricePerMTok']): number {
  return Math.round((answer.tokensIn ?? 0) * price.input + (answer.tokensOut ?? 0) * price.output);
}

export function adviceFallbackNotice(kind: AdviceFailure): string {
  switch (kind) {
    case 'sin_internet': return 'No hay internet para la IA: se ordenó con las reglas de siempre («Sin IA»).';
    case 'tope': return 'Se llegó al tope de IA del mes: se ordenó con las reglas de siempre («Sin IA»).';
    case 'sin_clave': return 'La IA elegida no tiene clave o dirección: se ordenó con las reglas de siempre («Sin IA»).';
    case 'sesion': return 'La sesión de la nube venció: se ordenó con las reglas de siempre («Sin IA»).';
    case 'invalida': return 'La IA respondió algo que no sirve: se ordenó con las reglas de siempre («Sin IA»).';
    default: return 'La IA no respondió: se ordenó con las reglas de siempre («Sin IA»).';
  }
}

export interface AdviceResult {
  items: AdviceItem[];
  source: 'ia' | 'reglas';
  notice?: string;
  /** El uso del mes después de esta consulta (para guardarlo en el equipo). */
  usage: AdviceUsage;
}

/**
 * Pide el consejo: sin proveedor, sin hechos o sin tope disponible → «Sin IA». Cada consulta que llega al proveedor
 * suma al contador (aunque falle: el proveedor puede haberla cobrado); el gasto suma solo con tokens conocidos.
 */
export async function runAdvice(
  summary: AdviceSummary,
  provider: AdviceProvider | null,
  opts: { usage: AdviceUsage; budget: AdviceBudget },
): Promise<AdviceResult> {
  const rules = (notice?: string, usage = opts.usage): AdviceResult => ({ items: rulesAdvice(summary), source: 'reglas', usage, ...(notice ? { notice } : {}) });
  if (!provider || !summary.facts.length) return rules();
  const problem = budgetProblem(opts.usage, opts.budget);
  if (problem) return rules(`${problem}: se ordenó con las reglas de siempre («Sin IA»).`);
  let usage: AdviceUsage = { ...opts.usage, queries: opts.usage.queries + 1 };
  try {
    const answer = await provider.advise(ADVICE_PROMPT, summaryPrompt(summary));
    usage = { ...usage, spentMicroUsd: usage.spentMicroUsd + answerCostMicroUsd(answer, provider.pricePerMTok) };
    const items = checkAdvice(answer.json, summary);
    if (!items) return rules(adviceFallbackNotice('invalida'), usage);
    return { items, source: 'ia', usage, notice: 'Ordenado por la IA: las cifras son las de la tienda; revisa cada consejo antes de actuar.' };
  } catch (e) {
    return rules(adviceFallbackNotice(e instanceof AdviceError ? e.kind : 'error'), usage);
  }
}
