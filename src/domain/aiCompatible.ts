/**
 * Proveedor «compatible con OpenAI» (bloque 168): cualquier API con `/chat/completions` (Groq, OpenRouter, DeepSeek,
 * un servidor propio…) con su dirección y su modelo, para cambiar a uno más barato sin programar. Sirve para la ficha del
 * dictado (`AiProvider`, mismo prompt y validación que la función `ai-proxy`) y para los consejos (`AdviceProvider`).
 *
 * La clave, si el servicio la pide, la escribe el dueño en Equipo › Configuración › Asistente y queda SOLO en este
 * equipo (localStorage): nunca en el código, en el repositorio ni en la nube. No sabe de red: recibe `fetch`.
 */
import { buildOpenAiRequest, parseOpenAiResponse } from '../../supabase/functions/ai-proxy/logic';
import { AdviceError, type AdviceFailure, type AdviceProvider } from './aiAdvice';
import { AiError, type AiProvider } from './aiAssistant';

export interface CompatConfig {
  /** Dirección base («https://api.groq.com/openai/v1») o completa («…/chat/completions»). */
  endpoint: string;
  model: string;
  /** Vacía si el servicio no pide clave (un servidor propio en la red de la tienda). */
  apiKey: string;
  /** Dólares por millón de tokens, para el tope de gasto (0 = gratis). */
  priceIn: number;
  priceOut: number;
}

export const DEFAULT_COMPAT: CompatConfig = { endpoint: '', model: '', apiKey: '', priceIn: 0, priceOut: 0 };

export const COMPAT_TIMEOUT_MS = 20_000;

/** Dirección final de `/chat/completions`. */
export function chatUrl(endpoint: string): string {
  const e = endpoint.trim().replace(/\/+$/, '');
  return /\/chat\/completions$/.test(e) ? e : `${e}/chat/completions`;
}

/** Problema de la configuración, o null si se puede usar. Solo https (o http en este mismo equipo / la red local). */
export function compatProblem(c: CompatConfig): string | null {
  const e = c.endpoint.trim();
  if (!e) return 'Escribe la dirección de la API (por ejemplo https://api.groq.com/openai/v1)';
  let url: URL;
  try {
    url = new URL(e);
  } catch {
    return 'La dirección de la API no es válida';
  }
  const local = /^(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)$/.test(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return 'La dirección debe empezar con https:// (http solo en la red de la tienda)';
  if (url.username || url.password) return 'No pongas usuario ni clave dentro de la dirección';
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/.test(c.model.trim())) return 'Escribe el nombre del modelo (letras, números, puntos, guiones, «/» o «:»)';
  if (c.apiKey.length > 400 || /\s/.test(c.apiKey.trim())) return 'La clave no tiene la forma esperada';
  for (const p of [c.priceIn, c.priceOut]) if (!Number.isFinite(p) || p < 0 || p > 1000) return 'El precio por millón de tokens va de 0 a 1000 dólares';
  return null;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

type Kind = AdviceFailure;

async function post(c: CompatConfig, fetchFn: Fetch, body: Record<string, unknown>, timeoutMs: number): Promise<{ ok: true; json: unknown } | { ok: false; kind: Kind; message: string }> {
  const problem = compatProblem(c);
  if (problem) return { ok: false, kind: 'sin_clave', message: problem };
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  let res: Response;
  try {
    res = await fetchFn(chatUrl(c.endpoint), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(c.apiKey.trim() ? { authorization: `Bearer ${c.apiKey.trim()}` } : {}) },
      body: JSON.stringify(body),
      ...(ctrl ? { signal: ctrl.signal } : {}),
    });
  } catch {
    return { ok: false, kind: 'sin_internet', message: 'No se pudo llegar a la API (sin internet o la dirección no responde)' };
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (res.status === 401 || res.status === 403) return { ok: false, kind: 'sin_clave', message: 'La API rechazó la clave' };
  if (res.status === 429 || res.status === 402) return { ok: false, kind: 'tope', message: 'La API dice que se pasó su cuota' };
  if (!res.ok) return { ok: false, kind: 'error', message: `La API respondió ${res.status}` };
  try {
    return { ok: true, json: await res.json() };
  } catch {
    return { ok: false, kind: 'invalida', message: 'La API no devolvió JSON' };
  }
}

/** Ficha del dictado con la API elegida (mismo prompt y validación que la cadena de la nube). */
export function compatProductProvider(c: CompatConfig, fetchFn: Fetch, timeoutMs = COMPAT_TIMEOUT_MS): AiProvider {
  return {
    id: 'compatible',
    label: `API compatible (${c.model.trim()})`,
    async completeProduct(req) {
      const body = buildOpenAiRequest({ text: req.text, ...(req.code ? { code: req.code } : {}), categories: req.categories, suppliers: req.suppliers, today: req.today }, { model: c.model.trim(), format: 'json' });
      const r = await post(c, fetchFn, body, timeoutMs);
      if (!r.ok) throw new AiError(r.kind === 'sin_clave' ? 'sin_clave' : r.kind, r.message);
      const a = parseOpenAiResponse(r.json);
      if (!a.ok) throw new AiError('invalida', `La API respondió algo que no sirve (${a.reason})`);
      return { ficha: a.ficha };
    },
  };
}

/** El texto del primer mensaje convertido en JSON (acepta ```json … ```). */
export function contentJson(json: unknown): unknown {
  const choices = (json as { choices?: unknown } | null)?.choices;
  const text = Array.isArray(choices) ? (choices[0] as { message?: { content?: unknown } } | undefined)?.message?.content : undefined;
  if (typeof text !== 'string') return null;
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  try {
    return JSON.parse(a >= 0 && b > a ? text.slice(a, b + 1) : text);
  } catch {
    return null;
  }
}

const tokens = (json: unknown, key: 'prompt_tokens' | 'completion_tokens'): number | undefined => {
  const v = (json as { usage?: Record<string, unknown> } | null)?.usage?.[key];
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
};

/** Consejos con la API elegida: cuenta los tokens que diga la API para el tope de gasto. */
export function compatAdviceProvider(c: CompatConfig, fetchFn: Fetch, timeoutMs = COMPAT_TIMEOUT_MS): AdviceProvider {
  return {
    label: `API compatible (${c.model.trim()})`,
    pricePerMTok: { input: c.priceIn, output: c.priceOut },
    async advise(system, prompt) {
      const body = {
        model: c.model.trim(),
        max_tokens: 1024,
        temperature: 0,
        messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
        response_format: { type: 'json_object' },
      };
      const r = await post(c, fetchFn, body, timeoutMs);
      if (!r.ok) throw new AdviceError(r.kind, r.message);
      const tIn = tokens(r.json, 'prompt_tokens');
      const tOut = tokens(r.json, 'completion_tokens');
      return { json: contentJson(r.json), ...(tIn != null ? { tokensIn: tIn } : {}), ...(tOut != null ? { tokensOut: tOut } : {}) };
    },
  };
}
