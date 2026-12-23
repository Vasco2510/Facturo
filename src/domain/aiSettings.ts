/**
 * Qué asistente usa este equipo (bloque 184). Es una preferencia del equipo (como el modo de la balanza), no un dato
 * del negocio: va en `localStorage` con su propia clave, sin tocar el estado de la app ni sus migraciones. Sin nada
 * guardado (o con algo ilegible) manda «Sin IA».
 */
import { AI_DEFAULT_MODEL } from './aiAssistant';
import { modelProblem } from './aiAnthropic';

export type AiProviderChoice = 'ninguna' | 'anthropic';

export interface AiSettings {
  provider: AiProviderChoice;
  model: string;
}

export const AI_SETTINGS_KEY = 'pos-app/ai-settings';

export const DEFAULT_AI_SETTINGS: AiSettings = { provider: 'ninguna', model: AI_DEFAULT_MODEL };

export const AI_PROVIDER_LABELS: Record<AiProviderChoice, string> = {
  ninguna: 'Sin IA (reglas del dictado)',
  // El id sigue siendo «anthropic» (lo guardado en cada equipo no cambia); desde el bloque 225 es una cadena.
  anthropic: 'IA en la nube (gratis primero; Claude al final)',
};

interface TextStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function normalizeAiSettings(raw: unknown): AiSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_AI_SETTINGS };
  const o = raw as Record<string, unknown>;
  const provider: AiProviderChoice = o.provider === 'anthropic' ? 'anthropic' : 'ninguna';
  const model = typeof o.model === 'string' && o.model.trim() && !modelProblem(o.model.trim()) ? o.model.trim() : AI_DEFAULT_MODEL;
  return { provider, model };
}

export function readAiSettings(store: TextStore | null | undefined): AiSettings {
  try {
    const text = store?.getItem(AI_SETTINGS_KEY);
    return normalizeAiSettings(text ? JSON.parse(text) : null);
  } catch {
    return { ...DEFAULT_AI_SETTINGS };
  }
}

/** Guarda la elección. Devuelve un texto si algo está mal (modelo inválido) o no se pudo guardar. */
export function writeAiSettings(store: TextStore | null | undefined, settings: AiSettings): string | null {
  const model = settings.model.trim() || AI_DEFAULT_MODEL;
  const problem = modelProblem(model);
  if (problem) return problem;
  try {
    store?.setItem(AI_SETTINGS_KEY, JSON.stringify({ provider: settings.provider, model }));
    return null;
  } catch {
    return 'No se pudo guardar la elección en este equipo';
  }
}
