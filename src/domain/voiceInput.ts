/**
 * Cómo dicta este equipo (bloque 225). Con la IA en la nube elegida y un navegador que puede grabar, el 🎤 graba el
 * audio y la función `ai-proxy` lo transcribe (Groq Whisper, luego Gemini); si no, o si esa transcripción falla, se
 * usa el dictado del navegador (gratis, sin red de IA). Lógica pura: el grabador está en `src/speech/recorder.ts`.
 */

export type VoiceMode = 'grabar' | 'navegador' | 'ninguno';

export function voiceMode(o: { usesAi: boolean; canRecord: boolean; hasSpeech: boolean; recordFailed?: boolean }): VoiceMode {
  if (o.usesAi && o.canRecord && !o.recordFailed) return 'grabar';
  return o.hasSpeech ? 'navegador' : 'ninguno';
}

/** Formatos en orden de preferencia (Chrome/Android: webm; Firefox: ogg; Safari/iPhone: mp4). */
export const RECORD_MIMES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'] as const;

/** El primer formato que el navegador sabe grabar, o null. */
export function pickRecordMime(isSupported: (mime: string) => boolean): string | null {
  for (const m of RECORD_MIMES) {
    try {
      if (isSupported(m)) return m;
    } catch {
      /* navegador raro: se prueba el siguiente */
    }
  }
  return null;
}

/** Un dictado no necesita más de un minuto; la función rechaza audios más largos. */
export const MAX_RECORD_MS = 60_000;

/** Bytes → base64 (sin el encabezado data:), por partes para no reventar la pila con audios largos. */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

/** Añade lo transcrito a lo que ya había en el cuadro. */
export function appendTranscript(current: string, text: string): string {
  const t = text.trim();
  if (!t) return current;
  const c = current.trim();
  return c ? `${c} ${t}` : t;
}
