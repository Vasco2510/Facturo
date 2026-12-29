/**
 * Grabador del dictado con IA (bloque 225): MediaRecorder del navegador. Solo la conexión con el navegador; las
 * decisiones están en `domain/voiceInput.ts`. El audio no se guarda en el equipo: se manda a transcribir y se suelta.
 */
import { MAX_RECORD_MS, pickRecordMime } from '../domain/voiceInput';

export function recordingSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia &&
    pickRecordMime((m) => MediaRecorder.isTypeSupported(m)) !== null
  );
}

export interface Recording {
  /** Termina y entrega el audio (onDone). */
  stop: () => void;
}

/** Empieza a grabar; se corta sola al minuto. `onDone` recibe el audio, `onError` un texto en español. */
export async function startRecording(h: { onDone: (audio: Blob) => void; onError: (msg: string) => void }): Promise<Recording | null> {
  const mime = pickRecordMime((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) {
    h.onError('Este navegador no puede grabar audio');
    return null;
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    h.onError('No se pudo usar el micrófono: revisa el permiso del navegador');
    return null;
  }
  const rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    clearTimeout(timer);
    h.onDone(new Blob(chunks, { type: mime }));
  };
  rec.onerror = () => h.onError('La grabación se cortó');
  rec.start();
  const timer = setTimeout(() => rec.state !== 'inactive' && rec.stop(), MAX_RECORD_MS);
  return { stop: () => rec.state !== 'inactive' && rec.stop() };
}
