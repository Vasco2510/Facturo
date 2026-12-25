/**
 * Conexión del asistente de IA con Supabase (bloque 184): `supabase.functions.invoke('ai-proxy')` y la elección del
 * proveedor según lo guardado en este equipo. La clave de Anthropic vive solo en el servidor (secreto de Supabase);
 * aquí viaja la sesión del usuario, nunca una clave de IA. Con backend local no hay función: solo «Sin IA».
 */
import { AiAssistant } from '../domain/aiAssistant';
import { anthropicProvider, type AiInvokeResult } from '../domain/aiAnthropic';
import { readAiSettings, type AiSettings } from '../domain/aiSettings';
import { backend } from './index';
import { bytesToBase64 } from '../domain/voiceInput';
import { invoiceFromAi, type InvoiceRead } from '../domain/invoiceCosts';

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
 * Bloque 241: manda la foto de la factura (ya achicada a 1600 px) a `ai-proxy`, que la lee con visión (Groq → Gemini →
 * Claude) y devuelve las líneas; aquí se limpian con `invoiceFromAi`. Nunca guarda nada.
 */
export async function readInvoiceWithAi(photoDataUrl: string): Promise<{ ok: true; invoice: InvoiceRead } | { ok: false; message: string }> {
  const img = splitDataUrl(photoDataUrl);
  if (!img) return { ok: false, message: 'La foto debe ser JPG, PNG o WebP' };
  const r = await invokeAiProxy({ task: 'factura', image: img.base64, mime: img.mime });
  if (!r.ok) return { ok: false, message: r.message };
  const d = r.data as { factura?: unknown; provider?: unknown; model?: unknown } | null;
  const via = `IA (${typeof d?.provider === 'string' ? d.provider : '?'}${typeof d?.model === 'string' ? ` ${d.model}` : ''})`;
  const invoice = invoiceFromAi(d?.factura, via);
  return invoice ? { ok: true, invoice } : { ok: false, message: 'La IA no encontró líneas de productos en la foto' };
}

/** El asistente que corresponde a lo elegido: «Anthropic» solo con backend supabase; si no, «Sin IA». */
export function createAssistant(settings: AiSettings = readAiSettings(safeStorage())): AiAssistant {
  if (settings.provider === 'anthropic' && aiAvailable()) return new AiAssistant(anthropicProvider(invokeAiProxy, settings.model));
  return new AiAssistant(null);
}

export function safeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}
