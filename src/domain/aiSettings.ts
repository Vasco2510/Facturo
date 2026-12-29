/**
 * Qué asistente usa este equipo (bloque 184; bloque 168: API compatible, tope de gasto y contador). Es una preferencia
 * del equipo (como el modo de la balanza), no un dato del negocio: va en `localStorage` con su propia clave, sin tocar el
 * estado de la app ni sus migraciones. Sin nada guardado (o con algo ilegible) manda «Sin IA».
 */
import { AI_DEFAULT_MODEL } from './aiAssistant';
import { DEFAULT_ADVICE_BUDGET, usageFor, type AdviceBudget, type AdviceUsage } from './aiBudget';
import { modelProblem } from './aiAnthropic';
import { compatProblem, DEFAULT_COMPAT, type CompatConfig } from './aiCompatible';

export type AiProviderChoice = 'ninguna' | 'anthropic' | 'compatible';

export interface AiSettings {
  provider: AiProviderChoice;
  /** Modelo de la cadena de la nube (el servidor solo acepta los permitidos). */
  model: string;
  /** Bloque 168: la API compatible con OpenAI (dirección, modelo, clave de este equipo y precios). */
  compatible: CompatConfig;
  /** Bloque 168: tope del mes para los consejos con la API compatible (la nube tiene además su propio tope). */
  budget: AdviceBudget;
}

export const AI_SETTINGS_KEY = 'pos-app/ai-settings';
export const AI_USAGE_KEY = 'pos-app/ai-usage';

export const DEFAULT_AI_SETTINGS: AiSettings = { provider: 'ninguna', model: AI_DEFAULT_MODEL, compatible: { ...DEFAULT_COMPAT }, budget: { ...DEFAULT_ADVICE_BUDGET } };

export const AI_PROVIDER_LABELS: Record<AiProviderChoice, string> = {
  ninguna: 'Sin IA (reglas de siempre)',
  // El id sigue siendo «anthropic» (lo guardado en cada equipo no cambia); desde el bloque 225 es una cadena.
  anthropic: 'IA en la nube (gratis primero; Claude al final)',
  compatible: 'Otra API compatible con OpenAI (dirección y modelo a elección)',
};

interface TextStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown, min: number, max: number, dflt: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : dflt);

export function normalizeAiSettings(raw: unknown): AiSettings {
  if (!raw || typeof raw !== 'object') return structuredClone(DEFAULT_AI_SETTINGS);
  const o = raw as Record<string, unknown>;
  const provider: AiProviderChoice = o.provider === 'anthropic' || o.provider === 'compatible' ? o.provider : 'ninguna';
  const model = typeof o.model === 'string' && o.model.trim() && !modelProblem(o.model.trim()) ? o.model.trim() : AI_DEFAULT_MODEL;
  const c = (o.compatible && typeof o.compatible === 'object' ? o.compatible : {}) as Record<string, unknown>;
  const compatible: CompatConfig = {
    endpoint: str(c.endpoint).trim(), model: str(c.model).trim(), apiKey: str(c.apiKey).trim(),
    priceIn: num(c.priceIn, 0, 1000, 0), priceOut: num(c.priceOut, 0, 1000, 0),
  };
  const b = (o.budget && typeof o.budget === 'object' ? o.budget : {}) as Record<string, unknown>;
  const budget: AdviceBudget = {
    monthlyCapUsd: num(b.monthlyCapUsd, 0, 1000, DEFAULT_ADVICE_BUDGET.monthlyCapUsd),
    maxQueries: Math.floor(num(b.maxQueries, 1, 100_000, DEFAULT_ADVICE_BUDGET.maxQueries)),
  };
  // Una API compatible mal configurada no se usa: vuelve a «Sin IA» (la pantalla muestra el problema al guardar).
  return { provider: provider === 'compatible' && compatProblem(compatible) ? 'ninguna' : provider, model, compatible, budget };
}

export function readAiSettings(store: TextStore | null | undefined): AiSettings {
  try {
    const text = store?.getItem(AI_SETTINGS_KEY);
    return normalizeAiSettings(text ? JSON.parse(text) : null);
  } catch {
    return structuredClone(DEFAULT_AI_SETTINGS);
  }
}

/** Problema de lo que se quiere guardar, o null. */
export function aiSettingsProblem(settings: AiSettings): string | null {
  const problem = modelProblem(settings.model.trim() || AI_DEFAULT_MODEL);
  if (problem) return problem;
  if (settings.provider === 'compatible') {
    const p = compatProblem(settings.compatible);
    if (p) return p;
  }
  const { monthlyCapUsd, maxQueries } = settings.budget;
  if (!Number.isFinite(monthlyCapUsd) || monthlyCapUsd < 0 || monthlyCapUsd > 1000) return 'El tope de gasto va de 0 a 1000 dólares al mes';
  if (!Number.isInteger(maxQueries) || maxQueries < 1 || maxQueries > 100_000) return 'El tope de consultas va de 1 a 100 000 al mes';
  return null;
}

/** Guarda la elección. Devuelve un texto si algo está mal o no se pudo guardar. */
export function writeAiSettings(store: TextStore | null | undefined, settings: AiSettings): string | null {
  const problem = aiSettingsProblem(settings);
  if (problem) return problem;
  const model = settings.model.trim() || AI_DEFAULT_MODEL;
  const c = settings.compatible;
  try {
    store?.setItem(AI_SETTINGS_KEY, JSON.stringify({
      provider: settings.provider, model,
      compatible: { endpoint: c.endpoint.trim(), model: c.model.trim(), apiKey: c.apiKey.trim(), priceIn: c.priceIn, priceOut: c.priceOut },
      budget: settings.budget,
    }));
    return null;
  } catch {
    return 'No se pudo guardar la elección en este equipo';
  }
}

/** Contador del mes en este equipo (`month` = AAAA-MM de Lima); otro mes empieza en cero. */
export function readAiUsage(store: TextStore | null | undefined, month: string): AdviceUsage {
  try {
    const raw = JSON.parse(store?.getItem(AI_USAGE_KEY) ?? 'null') as Partial<AdviceUsage> | null;
    const ok = raw && typeof raw.month === 'string' && Number.isInteger(raw.queries) && raw.queries! >= 0 && Number.isInteger(raw.spentMicroUsd) && raw.spentMicroUsd! >= 0;
    return usageFor(ok ? (raw as AdviceUsage) : null, month);
  } catch {
    return usageFor(null, month);
  }
}

export function writeAiUsage(store: TextStore | null | undefined, usage: AdviceUsage): void {
  try {
    store?.setItem(AI_USAGE_KEY, JSON.stringify(usage));
  } catch {
    /* sin espacio: el contador sigue en memoria esta vez */
  }
}

/** «US$ 0.0123» del gasto estimado. */
export function usdText(microUsd: number): string {
  return `US$ ${(microUsd / 1_000_000).toFixed(microUsd < 10_000 ? 4 : 2)}`;
}
