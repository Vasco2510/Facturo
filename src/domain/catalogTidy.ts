/**
 * Ordenar el catálogo (bloque 170): los nombres importados como «GASEOSA INCAKOLA 500ML» se proponen como nombre
 * «Gaseosa», marca «Inca Kola», contenido «500 ml» y categoría «Bebidas», y se marcan los posibles duplicados. Siempre es
 * una propuesta en lote: la persona marca cuáles aplica; nada cambia solo.
 *
 * Primero las reglas del dictado (`parseProductDictation`, gratis y sin internet). Con el asistente activo, la IA puede
 * mejorar la propuesta en un solo pedido para todo el lote; su respuesta se valida (largos, contenido que se entiende y
 * cuyas cifras ya estaban en el nombre, categoría existente) y si algo falla queda lo de las reglas.
 */
import { CATALOG_PROMPT, MAX_ADVICE_CHARS, MAX_CATALOG_ITEMS } from '../../supabase/functions/ai-proxy/logic';
import { AdviceError, answerCostMicroUsd, budgetProblem, type AdviceBudget, type AdviceProvider, type AdviceUsage } from './aiBudget';
import { KNOWN_BRANDS, parseProductDictation } from './productDictation';
import { productLabel, PROFILE_LIMITS } from './productProfile';
import { foldText } from './search';
import type { Product } from './types';

export type TidyField = 'name' | 'brand' | 'content' | 'category';

export interface TidyValues {
  name: string;
  brand?: string;
  content?: string;
  category?: string;
}

export interface TidyProposal {
  productId: string;
  before: TidyValues;
  after: TidyValues;
  changed: TidyField[];
  source: 'reglas' | 'ia';
  /** Otros productos activos que quedarían con el mismo nombre completo (posible duplicado). */
  duplicates: string[];
}

export const TIDY_FIELD_LABEL: Record<TidyField, string> = { name: 'Nombre', brand: 'Marca', content: 'Contenido', category: 'Categoría' };
export const TIDY_MAX_BATCH = MAX_CATALOG_ITEMS;
export const TIDY_NAME_MAX = 60;

const valuesOf = (p: Pick<Product, 'name' | 'brand' | 'content' | 'category'>): TidyValues => ({
  name: p.name, ...(p.brand ? { brand: p.brand } : {}), ...(p.content ? { content: p.content } : {}), ...(p.category ? { category: p.category } : {}),
});

/** Marcas pegadas en un nombre importado («INCAKOLA», «COCACOLA»): se separan como la marca conocida. */
export function unglueBrands(text: string, brands: readonly string[] = KNOWN_BRANDS.map((b) => b.name)): string {
  const glued = new Map(brands.filter((b) => /\s/.test(b)).map((b) => [foldText(b).replace(/[^a-z0-9]/g, ''), b]));
  return text
    .split(/(\s+)/)
    .map((tok) => glued.get(foldText(tok).replace(/[^a-z0-9]/g, '')) ?? tok)
    .join('');
}

/** ¿Parece un nombre importado sin ordenar? Todo en mayúsculas, o sin marca/contenido que el nombre sí trae. */
export function looksRaw(p: Pick<Product, 'name'>): boolean {
  const letters = p.name.replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ]/g, '');
  return letters.length >= 4 && letters === letters.toUpperCase();
}

const fieldsOrder: TidyField[] = ['name', 'brand', 'content', 'category'];

function changedFields(before: TidyValues, after: TidyValues): TidyField[] {
  return fieldsOrder.filter((f) => (after[f] ?? '') !== (before[f] ?? '') && (after[f] ?? '') !== '');
}

/** Propuesta de las reglas para un producto, o null si no hay nada que mejorar. Nunca borra lo que ya tenía. */
export function rulesProposal(p: Product, categories: readonly string[], brands: readonly string[] = []): TidyProposal | null {
  const before = valuesOf(p);
  const raw = looksRaw(p);
  const text = unglueBrands(p.name, [...KNOWN_BRANDS.map((b) => b.name), ...brands]).toLowerCase();
  const d = parseProductDictation(text, { categories: [...categories], suppliers: [], brands: [...brands] });
  const name = d.name?.value ? d.name.value.slice(0, TIDY_NAME_MAX) : '';
  const category = p.category ? { category: p.category } : d.category?.value && !d.category.value.isNew ? { category: d.category.value.name } : {};
  // Un nombre ya escrito a mano (no todo en mayúsculas) no se parte: marca y contenido quedarían repetidos en la
  // etiqueta. Solo se le propone la categoría que le falte.
  const after: TidyValues = raw && name
    ? {
        name,
        ...(p.brand ? { brand: p.brand } : d.brand?.value ? { brand: d.brand.value } : {}),
        ...(p.content ? { content: p.content } : d.content?.value ? { content: d.content.value.label } : {}),
        ...category,
      }
    : { ...before, ...category };
  const changed = changedFields(before, after);
  return changed.length ? { productId: p.id, before, after, changed, source: 'reglas', duplicates: [] } : null;
}

const keyOf = (v: TidyValues) => foldText(productLabel(v)).replace(/\s+/g, ' ').trim();

/**
 * Propuestas para los productos activos (los importados sin ordenar primero) y los posibles duplicados: productos
 * activos que, con lo propuesto, quedan con el mismo nombre completo y la misma unidad.
 */
export function tidyPlan(products: readonly Product[], opts: { categories: readonly string[]; brands?: readonly string[] }): TidyProposal[] {
  const active = products.filter((p) => p.active && !p.combo?.length);
  const proposals = active.map((p) => rulesProposal(p, opts.categories, opts.brands)).filter((x): x is TidyProposal => x != null);
  return withDuplicates(proposals, active);
}

/** Recalcula los duplicados de cada propuesta contra los demás productos activos (con lo propuesto aplicado). */
export function withDuplicates(proposals: readonly TidyProposal[], active: readonly Product[]): TidyProposal[] {
  const after = new Map(proposals.map((x) => [x.productId, x.after]));
  const groups = new Map<string, string[]>();
  for (const p of active) {
    const k = `${p.unit}|${keyOf(after.get(p.id) ?? valuesOf(p))}`;
    groups.set(k, [...(groups.get(k) ?? []), p.id]);
  }
  const unit = new Map(active.map((p) => [p.id, p.unit]));
  return proposals.map((x) => {
    const ids = groups.get(`${unit.get(x.productId)}|${keyOf(x.after)}`) ?? [];
    return { ...x, duplicates: ids.filter((id) => id !== x.productId) };
  });
}

// ───────────── IA en lote ─────────────

/** La instrucción vive en `ai-proxy` (la nube la usa ahí; un proveedor compatible la recibe desde el equipo). */
export const TIDY_PROMPT = CATALOG_PROMPT;

/** Lo que viaja a la IA: los nombres actuales (sin precios, stock ni clientes) y las categorías de la tienda. */
export function tidyPromptText(proposals: readonly TidyProposal[], categories: readonly string[]): string {
  const head = `Categorías: ${categories.join(', ') || '(ninguna)'}\nProductos (id | nombre):`;
  const out = [head];
  let size = head.length;
  for (const [i, x] of proposals.slice(0, TIDY_MAX_BATCH).entries()) {
    const line = `p${i + 1} | ${x.before.name}${x.before.brand ? ` ${x.before.brand}` : ''}${x.before.content ? ` ${x.before.content}` : ''}`;
    if (size + line.length + 1 > MAX_ADVICE_CHARS) break;
    out.push(line);
    size += line.length + 1;
  }
  return out.join('\n');
}

const cleanText = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/\s+/g, ' ').trim();
  return t && t.length <= max ? t : undefined;
};

const CONTENT_RE = /^(\d+(?:[.,]\d+)?)\s?(ml|l|g|kg|und|oz)$/i;

/**
 * Junta la respuesta de la IA con las propuestas de las reglas. Un valor que no pasa (muy largo, contenido que no se
 * entiende o con cifras que no estaban en el nombre, categoría que no existe) deja el de las reglas. Null si la
 * respuesta no tiene la forma pedida.
 */
export function checkTidy(raw: unknown, proposals: readonly TidyProposal[], categories: readonly string[]): TidyProposal[] | null {
  const list = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { productos?: unknown }).productos : undefined;
  if (!Array.isArray(list)) return null;
  const byId = new Map(proposals.slice(0, TIDY_MAX_BATCH).map((x, i) => [`p${i + 1}`, x]));
  const cats = new Map(categories.map((c) => [foldText(c), c]));
  const got = new Map<string, TidyProposal>();
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const id = (it as { id?: unknown }).id;
    const base = typeof id === 'string' ? byId.get(id) : undefined;
    if (!base || got.has(base.productId)) continue;
    const o = it as Record<string, unknown>;
    const name = cleanText(o.nombre, TIDY_NAME_MAX);
    const brand = cleanText(o.marca, PROFILE_LIMITS.brand);
    const contentRaw = cleanText(o.contenido, PROFILE_LIMITS.content);
    const original = `${base.before.name} ${base.before.content ?? ''}`;
    const digits = (s: string): string[] => s.match(/\d+(?:[.,]\d+)?/g) ?? [];
    const content = contentRaw && CONTENT_RE.test(contentRaw) && digits(contentRaw).every((n) => digits(original).includes(n)) ? contentRaw : undefined;
    const category = typeof o.categoria === 'string' ? cats.get(foldText(o.categoria.trim())) : undefined;
    // Lo que la persona ya tenía cargado no se pisa; un nombre escrito a mano solo recibe la categoría.
    const raw = looksRaw({ name: base.before.name });
    const after: TidyValues = !raw
      ? { ...base.before, ...(base.before.category ? {} : category ? { category } : base.after.category ? { category: base.after.category } : {}) }
      : {
      name: name ?? base.after.name,
      ...(base.before.brand ? { brand: base.before.brand } : brand ? { brand } : base.after.brand ? { brand: base.after.brand } : {}),
      ...(base.before.content ? { content: base.before.content } : content ? { content } : base.after.content ? { content: base.after.content } : {}),
      ...(base.before.category ? { category: base.before.category } : category ? { category } : base.after.category ? { category: base.after.category } : {}),
      };
    const changed = changedFields(base.before, after);
    got.set(base.productId, { ...base, after, changed, source: 'ia' });
  }
  if (!got.size) return null;
  return proposals.map((x) => got.get(x.productId) ?? x).filter((x) => x.changed.length > 0);
}

export interface TidyResult {
  proposals: TidyProposal[];
  source: 'ia' | 'reglas';
  notice?: string;
  /** El uso del mes después de la consulta (mismo contador y tope que los consejos del Almacén). */
  usage: AdviceUsage;
}

const RULES_LEFT = ': quedan las propuestas de las reglas.';

/** Pide a la IA que mejore las propuestas (un solo pedido). Tope mensual o cualquier falla → las de las reglas, con aviso. */
export async function aiTidy(
  proposals: TidyProposal[],
  provider: AdviceProvider | null,
  ctx: { categories: readonly string[]; active: readonly Product[]; usage: AdviceUsage; budget: AdviceBudget },
): Promise<TidyResult> {
  const rules = (notice?: string, usage = ctx.usage): TidyResult => ({ proposals, source: 'reglas', usage, ...(notice ? { notice } : {}) });
  if (!provider || !proposals.length) return rules();
  const problem = budgetProblem(ctx.usage, ctx.budget);
  if (problem) return rules(problem + RULES_LEFT);
  let usage: AdviceUsage = { ...ctx.usage, queries: ctx.usage.queries + 1 };
  try {
    const answer = await provider.advise(TIDY_PROMPT, tidyPromptText(proposals, ctx.categories));
    usage = { ...usage, spentMicroUsd: usage.spentMicroUsd + answerCostMicroUsd(answer, provider.pricePerMTok) };
    const merged = checkTidy(answer.json, proposals, ctx.categories);
    if (!merged) return rules('La IA respondió algo que no sirve' + RULES_LEFT, usage);
    return { proposals: withDuplicates(merged, ctx.active), source: 'ia', usage, notice: 'La IA mejoró las propuestas: revísalas antes de aplicar.' };
  } catch (e) {
    const kind = e instanceof AdviceError ? e.kind : 'error';
    const why = kind === 'sin_internet' ? 'No hay internet para la IA' : kind === 'tope' ? 'Se llegó al tope de IA del mes' : kind === 'sin_clave' ? 'La IA elegida no tiene clave o dirección' : 'La IA no respondió';
    return rules(why + RULES_LEFT, usage);
  }
}

/** El producto con lo propuesto, listo para `saveProduct`. */
export function applyTidy<T extends Pick<Product, 'name' | 'brand' | 'content' | 'category'>>(p: T, x: TidyProposal): T {
  const next = { ...p, name: x.after.name };
  if (x.after.brand) next.brand = x.after.brand;
  if (x.after.content) next.content = x.after.content;
  if (x.after.category) next.category = x.after.category;
  return next;
}
