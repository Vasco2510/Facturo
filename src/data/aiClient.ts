/**
 * Conexión del asistente de IA con Supabase (bloque 184): `supabase.functions.invoke('ai-proxy')` y la elección del
 * proveedor según lo guardado en este equipo. La clave de Anthropic vive solo en el servidor (secreto de Supabase);
 * aquí viaja la sesión del usuario, nunca una clave de IA. Con backend local no hay función: solo «Sin IA».
 */
import { AiAssistant } from '../domain/aiAssistant';
import { anthropicProvider, cloudAdviceProvider, type AiInvokeResult } from '../domain/aiAnthropic';
import type { AdviceResult, AdviceSummary } from '../domain/aiAdvice';
import type { AdviceProvider } from '../domain/aiBudget';
import type { TidyProposal, TidyResult } from '../domain/catalogTidy';
import type { Product } from '../domain/types';
import { compatAdviceProvider, compatProductProvider } from '../domain/aiCompatible';
import { readAiSettings, readAiUsage, writeAiUsage, type AiSettings } from '../domain/aiSettings';
import { backend } from './index';
import { bytesToBase64 } from '../domain/voiceInput';
import { invoiceFromAi, type InvoiceRead } from '../domain/invoiceCosts';
import { cleanInvoiceRead } from '../domain/invoiceInbox';
import type { IntakeOutcome, IntakePort } from '../domain/supplierIntake';
import { shrinkForAi } from '../settings/resizeLogo';

/** ¿Puede este equipo usar un proveedor de IA? (hace falta la nube: la función y la sesión están en Supabase). */
export function aiAvailable(): boolean {
  return backend.kind === 'supabase';
}

/** Llama a la función `ai-proxy` y normaliza la respuesta (ver `AiInvokeResult`). */
export async function invokeAiProxy(body: Record<string, unknown>): Promise<AiInvokeResult> {
  if (backend.kind !== 'supabase') return { ok: false, message: 'La IA solo funciona con la nube (VITE_BACKEND=supabase)' };
  try {
    const { getSupabase } = await import('./supabaseClient');
    const sb = await getSupabase(backend.config);
    const { data, error } = await sb.functions.invoke('ai-proxy', { body });
    if (!error) return { ok: true, data };
    const context = (error as { context?: unknown }).context;
    if (typeof Response !== 'undefined' && context instanceof Response) {
      try {
        const j = (await context.json()) as { error?: unknown; code?: unknown };
        return { ok: false, status: context.status, ...(typeof j.code === 'string' ? { code: j.code } : {}), message: typeof j.error === 'string' ? j.error : error.message };
      } catch {
        return { ok: false, status: context.status, message: error.message };
      }
    }
    return { ok: false, message: error.message, offline: error.name === 'FunctionsFetchError' };
  } catch (e) {
    return { ok: false, message: (e as Error).message, offline: true };
  }
}

/**
 * Bloque 225: manda el audio grabado a `ai-proxy`, que lo transcribe (Groq Whisper → Gemini). Devuelve el texto o un
 * error en español; quien llama sigue con el dictado del navegador si falla.
 */
export async function transcribeAudio(audio: Blob): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const bytes = new Uint8Array(await audio.arrayBuffer());
  const r = await invokeAiProxy({ audio: bytesToBase64(bytes), mime: audio.type });
  if (!r.ok) return { ok: false, message: r.message };
  const text = (r.data as { text?: unknown } | null)?.text;
  return typeof text === 'string' && text.trim() ? { ok: true, text } : { ok: false, message: 'No se entendió el audio' };
}

/** «data:image/jpeg;base64,AAAA» → { mime, base64 }; null si no es una imagen en data URL. */
export function splitDataUrl(dataUrl: string): { mime: string; base64: string } | null {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  return m ? { mime: m[1], base64: m[2] } : null;
}

/**
 * Bloque 241: manda la foto de la factura (una copia de 1280 px, bloque 257) a `ai-proxy`, que la lee con visión
 * (Fireworks → Groq → Gemini → Claude) y devuelve las líneas; aquí se limpian con `invoiceFromAi`. Nunca guarda nada.
 */
export async function readInvoiceWithAi(photoDataUrl: string): Promise<{ ok: true; invoice: InvoiceRead } | { ok: false; message: string }> {
  const img = splitDataUrl(await shrinkForAi(photoDataUrl));
  if (!img) return { ok: false, message: 'La foto debe ser JPG, PNG o WebP' };
  const r = await invokeAiProxy({ task: 'factura', image: img.base64, mime: img.mime });
  if (!r.ok) return { ok: false, message: r.message };
  const d = r.data as { factura?: unknown; provider?: unknown; model?: unknown } | null;
  const via = `IA (${typeof d?.provider === 'string' ? d.provider : '?'}${typeof d?.model === 'string' ? ` ${d.model}` : ''})`;
  const invoice = invoiceFromAi(d?.factura, via);
  return invoice ? { ok: true, invoice } : { ok: false, message: 'La IA no encontró líneas de productos en la foto' };
}

const viaOf = (d: { provider?: unknown; model?: unknown } | null) =>
  `IA (${typeof d?.provider === 'string' ? d.provider : '?'}${typeof d?.model === 'string' ? ` ${d.model}` : ''})`;

/**
 * Bloque 254, paso 1: la foto de la factura → texto copiado (visión: Groq → Gemini → Claude). Un `ai-proxy` viejo
 * responde «Tarea desconocida»: quien llama sigue con la lectura en un solo paso.
 */
export async function transcribeInvoicePhoto(photoDataUrl: string): Promise<IntakeOutcome<string>> {
  const img = splitDataUrl(await shrinkForAi(photoDataUrl));
  if (!img) return { ok: false, message: 'La foto debe ser JPG, PNG o WebP' };
  const r = await invokeAiProxy({ task: 'transcribir', image: img.base64, mime: img.mime });
  if (!r.ok) return { ok: false, message: r.message };
  const d = r.data as { texto?: unknown; provider?: unknown; model?: unknown } | null;
  return typeof d?.texto === 'string' && d.texto.trim() ? { ok: true, value: d.texto, via: viaOf(d) } : { ok: false, message: 'La IA no copió texto de la foto' };
}

/** Bloque 254, paso 2: el texto copiado → la factura en líneas, con un modelo de texto (gpt-oss-20b primero). */
export async function orderInvoiceText(text: string): Promise<IntakeOutcome<InvoiceRead>> {
  const r = await invokeAiProxy({ task: 'ordenar', text: text.slice(0, 12_000) });
  if (!r.ok) return { ok: false, message: r.message };
  const d = r.data as { factura?: unknown; provider?: unknown; model?: unknown } | null;
  const via = viaOf(d);
  const invoice = invoiceFromAi(d?.factura, via);
  return invoice ? { ok: true, value: invoice, via } : { ok: false, message: 'La IA no encontró líneas de productos en el texto' };
}

/** Los tres pasos de `runIntake` con ai-proxy (solo con la nube; en local no hay IA y se llena a mano o se pega texto). */
/** Llave de la lectura falsa de las pruebas e2e (solo en desarrollo; el build de producción no la incluye). */
export const E2E_READ_KEY = 'pos-app/e2e-lectura';

function devFakeRead(): InvoiceRead | null {
  const raw = safeStorage()?.getItem(E2E_READ_KEY);
  if (!raw) return null;
  try {
    return cleanInvoiceRead(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function aiIntakePort(): IntakePort {
  if (import.meta.env.DEV) {
    // Bloque 262: el backend local no tiene IA; el e2e del almacén deja aquí la lectura que «devuelve la IA».
    const fake = devFakeRead();
    if (fake) return { direct: async () => ({ ok: true, value: fake, via: fake.via }) };
  }
  if (!aiAvailable()) return {};
  return {
    transcribe: transcribeInvoicePhoto,
    order: orderInvoiceText,
    direct: async (photo) => {
      const r = await readInvoiceWithAi(photo);
      return r.ok ? { ok: true, value: r.invoice, via: r.invoice.via } : r;
    },
  };
}

const browserFetch = (url: string, init: RequestInit) => fetch(url, init);

/**
 * El asistente que corresponde a lo elegido: la nube solo con backend supabase; la API compatible desde este equipo
 * (con su clave de este equipo); si no, «Sin IA».
 */
export function createAssistant(settings: AiSettings = readAiSettings(safeStorage())): AiAssistant {
  if (settings.provider === 'anthropic' && aiAvailable()) return new AiAssistant(anthropicProvider(invokeAiProxy, settings.model));
  if (settings.provider === 'compatible') return new AiAssistant(compatProductProvider(settings.compatible, browserFetch));
  return new AiAssistant(null);
}

/** Bloque 168: quién da los consejos según lo elegido (null = «Sin IA»). */
export function createAdviceProvider(settings: AiSettings = readAiSettings(safeStorage()), task: 'consejo' | 'catalogo' = 'consejo'): AdviceProvider | null {
  if (settings.provider === 'anthropic' && aiAvailable()) return cloudAdviceProvider(invokeAiProxy, task);
  if (settings.provider === 'compatible') return compatAdviceProvider(settings.compatible, browserFetch);
  return null;
}

/** Pide los consejos con lo elegido y guarda el contador del mes de este equipo. `month` = AAAA-MM de Lima. */
export async function askAdvice(summary: AdviceSummary, month: string): Promise<AdviceResult> {
  const settings = readAiSettings(safeStorage());
  // La lógica del Almacén se carga recién aquí (no en la carga inicial de la app).
  const { runAdvice } = await import('../domain/aiAdvice');
  const r = await runAdvice(summary, createAdviceProvider(settings), { usage: readAiUsage(safeStorage(), month), budget: settings.budget });
  writeAiUsage(safeStorage(), r.usage);
  return r;
}

/** Bloque 170: la IA mejora las propuestas de «Ordenar catálogo» (mismo contador y tope del mes que los consejos). */
export async function askTidy(proposals: TidyProposal[], ctx: { categories: readonly string[]; active: readonly Product[] }, month: string): Promise<TidyResult> {
  const settings = readAiSettings(safeStorage());
  const { aiTidy } = await import('../domain/catalogTidy');
  const r = await aiTidy(proposals, createAdviceProvider(settings, 'catalogo'), { ...ctx, usage: readAiUsage(safeStorage(), month), budget: settings.budget });
  writeAiUsage(safeStorage(), r.usage);
  return r;
}

export function safeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}
