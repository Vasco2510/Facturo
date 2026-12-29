/**
 * Asistente de IA (bloque 184, base del 168). `AiAssistant` completa la ficha de un producto a partir del dictado con
 * proveedores intercambiables:
 *  - «Sin IA» (por defecto, sin proveedor): `parseProductDictation`, las reglas del bloque 182.
 *  - «Anthropic»: un `AiProvider` que llama a la función `ai-proxy` de Supabase (la clave nunca llega al navegador).
 *
 * Reglas fijas: la IA solo propone (el dueño revisa cada campo en la pantalla); la respuesta pasa por el mismo
 * validador de la función (`checkFicha`) y por `draftFromAi`, que además rellena lo que la IA dejó vacío con lo que
 * entendieron las reglas; si algo falla (sin internet, tope mensual, respuesta inválida) se usa «Sin IA» y se avisa.
 * Al proveedor solo viaja el dictado, el código y los nombres de categorías y proveedores: nada de clientes.
 */
import { checkFicha, MAX_TEXT_CHARS, type AiFicha } from '../../supabase/functions/ai-proxy/logic';
import { localDayKey } from './closing';
import { isValidDay } from './expiry';
import { formatPEN } from './money';
import {
  contentLabel,
  parseProductDictation,
  type Confidence,
  type DictationContext,
  type DraftField,
  type ProductDraft,
} from './productDictation';
import { foldText } from './search';

export const AI_DEFAULT_MODEL = 'claude-haiku-4-5';
export const AI_TEXT_MAX = MAX_TEXT_CHARS;

/** Qué pidió la pantalla: lo único que sale del equipo hacia la IA. */
export interface AiProductRequest {
  text: string;
  code?: string;
  categories: string[];
  suppliers: string[];
  today: string;
}

/** Por qué no se pudo usar la IA. */
export type AiFailure = 'sin_internet' | 'tope' | 'sin_clave' | 'sesion' | 'sin_migracion' | 'invalida' | 'error';

export class AiError extends Error {
  constructor(public readonly kind: AiFailure, message: string) {
    super(message);
    this.name = 'AiError';
  }
}

export interface AiProviderAnswer {
  /** La ficha tal como vino (sin validar). */
  ficha: unknown;
  /** Consultas usadas este mes y el tope, si el proveedor los dice. */
  used?: number;
  limit?: number;
}

export interface AiProvider {
  readonly id: 'anthropic' | 'compatible';
  readonly label: string;
  completeProduct(req: AiProductRequest): Promise<AiProviderAnswer>;
}

export interface AiCompletion {
  draft: ProductDraft;
  /** `ia` si la ficha salió del proveedor; `reglas` si salió de «Sin IA» (por elección o como respaldo). */
  source: 'ia' | 'reglas';
  /** Aviso para el dueño (respaldo a «Sin IA», revisar lo que propuso la IA). */
  notice?: string;
  used?: number;
  limit?: number;
}

export interface AiDictationContext extends DictationContext {
  /** Código escaneado del producto (ayuda a la IA a reconocerlo). */
  code?: string;
}

export function fallbackNotice(kind: AiFailure): string {
  switch (kind) {
    case 'sin_internet': return 'No hay internet para la IA: se llenó la ficha con las reglas de siempre («Sin IA»).';
    case 'tope': return 'Se llegó al tope mensual de consultas de IA: se llenó la ficha con las reglas de siempre («Sin IA»).';
    case 'sin_clave': return 'La IA todavía no está encendida en el servidor: se llenó la ficha con las reglas de siempre («Sin IA»).';
    case 'sesion': return 'La sesión de la nube venció: se llenó la ficha con las reglas de siempre. Vuelve a entrar para usar la IA.';
    case 'sin_migracion': return 'Falta preparar la base para la IA (migración 0024): se llenó la ficha con las reglas de siempre.';
    case 'invalida': return 'La IA devolvió algo que no se pudo usar: se llenó la ficha con las reglas de siempre («Sin IA»).';
    default: return 'La IA no respondió bien: se llenó la ficha con las reglas de siempre («Sin IA»).';
  }
}

export class AiAssistant {
  constructor(private readonly provider: AiProvider | null = null) {}

  /** «Sin IA» o el nombre del proveedor. */
  get label(): string {
    return this.provider?.label ?? 'Sin IA';
  }

  get usesAi(): boolean {
    return this.provider != null;
  }

  async completeProduct(text: string, ctx: AiDictationContext): Promise<AiCompletion> {
    const { code, ...rulesCtx } = ctx;
    const rules = parseProductDictation(text, rulesCtx);
    if (!this.provider) return { draft: rules, source: 'reglas' };
    if (!text.trim()) return { draft: rules, source: 'reglas' };
    if (text.length > AI_TEXT_MAX) {
      return { draft: rules, source: 'reglas', notice: `El dictado es muy largo para la IA (máximo ${AI_TEXT_MAX} caracteres): se usaron las reglas de siempre.` };
    }
    const today = ctx.today ?? localDayKey(new Date().toISOString());
    try {
      const answer = await this.provider.completeProduct({
        text,
        ...(code ? { code } : {}),
        categories: [...ctx.categories],
        suppliers: ctx.suppliers.map((s) => s.name),
        today,
      });
      const ficha = checkFicha(answer.ficha);
      if (!ficha) throw new AiError('invalida', 'La ficha de la IA no tiene la forma esperada');
      const made = draftFromAi(ficha, rules, { ...rulesCtx, today });
      if ('error' in made) throw new AiError('invalida', made.error);
      return {
        draft: made,
        source: 'ia',
        notice: `Ficha completada con ${this.provider.label}: es una propuesta, revisa cada campo antes de guardar.`,
        ...(answer.used != null ? { used: answer.used } : {}),
        ...(answer.limit != null ? { limit: answer.limit } : {}),
      };
    } catch (e) {
      const kind: AiFailure = e instanceof AiError ? e.kind : 'error';
      return { draft: rules, source: 'reglas', notice: fallbackNotice(kind) };
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// De la ficha de la IA al borrador (el mismo tipo que arma `parseProductDictation`)

const AI_CONF: Confidence = 'media';
const MAX_MONEY_SOLES = 100_000;
const MAX_QTY = 1_000_000;

const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const clean = (s: string | null) => (s == null ? undefined : s.replace(/\s+/g, ' ').trim() || undefined);

/** Si las reglas entendieron lo mismo, se conserva su confianza (más alta); si no, la de la IA (media: se revisa). */
function pick<T>(value: T, rulesField: DraftField<T> | undefined): DraftField<T> {
  return rulesField && rulesField.value === value ? rulesField : { value, confidence: AI_CONF };
}

/**
 * Valida la ficha de la IA y arma el borrador. Un monto fuera de rango o sin nombre es un error (se usa «Sin IA»);
 * un vencimiento mal escrito solo se descarta con aviso. Lo que la IA no dijo se completa con lo que entendieron las
 * reglas. Nunca inventa: los campos vacíos quedan vacíos.
 */
export function draftFromAi(ficha: AiFicha, rules: ProductDraft, ctx: DictationContext): ProductDraft | { error: string } {
  const today = ctx.today ?? localDayKey(new Date().toISOString());
  const warnings: string[] = [];

  const money = (v: number | null, label: string): number | undefined | { error: string } => {
    if (v == null || v === 0) return undefined;
    if (v < 0 || v > MAX_MONEY_SOLES) return { error: `${label} fuera de rango (${v})` };
    return Math.round(v * 100);
  };
  const qty = (v: number | null, label: string): number | undefined | { error: string } => {
    if (v == null) return undefined;
    if (v < 0 || v > MAX_QTY) return { error: `${label} fuera de rango (${v})` };
    return Math.round(v * 1000) / 1000;
  };
  const price = money(ficha.price_soles, 'El precio');
  if (typeof price === 'object') return price;
  const cost = money(ficha.cost_soles, 'El costo');
  if (typeof cost === 'object') return cost;
  const stock = qty(ficha.stock, 'El stock');
  if (typeof stock === 'object') return stock;
  const minStock = qty(ficha.min_stock, 'El stock mínimo');
  if (typeof minStock === 'object') return minStock;

  const nameText = clean(ficha.name);
  const brandText = clean(ficha.brand);
  if (!nameText && !rules.name && !brandText) return { error: 'La IA no devolvió un nombre' };

  const draft: ProductDraft = { text: rules.text, unit: rules.unit, leftover: [], warnings };
  if (nameText) draft.name = pick(capitalize(nameText), rules.name);
  else if (rules.name) draft.name = rules.name;
  if (brandText) draft.brand = pick(brandText, rules.brand);
  else if (rules.brand) draft.brand = rules.brand;

  if (ficha.content_amount != null && ficha.content_unit != null) {
    const amount = ficha.content_amount;
    if (amount <= 0 || amount > MAX_QTY) return { error: `El contenido fuera de rango (${amount})` };
    const content = { amount, unit: ficha.content_unit, label: contentLabel({ amount, unit: ficha.content_unit }) };
    draft.content = rules.content && rules.content.value.label === content.label ? rules.content : { value: content, confidence: AI_CONF };
  } else if (rules.content) {
    draft.content = rules.content;
  }

  if (ficha.unit) draft.unit = pick(ficha.unit, rules.unit);

  const category = clean(ficha.category);
  if (category) {
    const existing = ctx.categories.find((c) => foldText(c) === foldText(category));
    draft.category = existing
      ? { value: { name: existing, isNew: false }, confidence: AI_CONF }
      : { value: { name: capitalize(category), isNew: true }, confidence: 'baja' };
  } else if (rules.category) draft.category = rules.category;

  if (price != null) draft.priceCents = pick(price, rules.priceCents);
  else if (rules.priceCents) draft.priceCents = rules.priceCents;
  if (cost != null) draft.costCents = pick(cost, rules.costCents);
  else if (rules.costCents) draft.costCents = rules.costCents;
  if (stock != null) draft.stock = pick(stock, rules.stock);
  else if (rules.stock) draft.stock = rules.stock;
  if (minStock != null) draft.minStock = pick(minStock, rules.minStock);
  else if (rules.minStock) draft.minStock = rules.minStock;

  const supplier = clean(ficha.supplier);
  if (supplier) {
    const existing = ctx.suppliers.find((s) => foldText(s.name) === foldText(supplier));
    draft.supplier = existing
      ? { value: { id: existing.id, name: existing.name, isNew: false }, confidence: AI_CONF }
      : { value: { name: capitalize(supplier), isNew: true }, confidence: 'baja' };
  } else if (rules.supplier) draft.supplier = rules.supplier;

  const expiry = clean(ficha.expiry);
  if (expiry) {
    if (isValidDay(expiry)) {
      draft.expiry = pick(expiry, rules.expiry);
      if (expiry < today) warnings.push(`El vencimiento ${expiry} ya pasó`);
    } else {
      warnings.push(`La IA propuso un vencimiento inválido («${expiry}»): se descartó`);
      if (rules.expiry) draft.expiry = rules.expiry;
    }
  } else if (rules.expiry) draft.expiry = rules.expiry;

  const note = clean(ficha.note);
  if (note) draft.note = { value: note, confidence: AI_CONF };
  else if (rules.note) draft.note = rules.note;

  if (draft.priceCents && draft.costCents && draft.costCents.value > draft.priceCents.value) {
    warnings.push(`El costo (${formatPEN(draft.costCents.value)}) es mayor que el precio (${formatPEN(draft.priceCents.value)})`);
  }
  return draft;
}
