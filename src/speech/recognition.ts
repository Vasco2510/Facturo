/**
 * Dictado con la Web Speech API del navegador (bloque 183), sin paquetes. Chrome en Android y Safari en iPhone la
 * tienen (con prefijo `webkit`); Firefox no: ahí la pantalla ofrece el cuadro de texto para usar el micrófono del
 * teclado. Las partes puras (juntar el texto, mensajes de error) están en domain/productRegister.ts.
 */
import { speechErrorText, speechText, type SpeechChunk } from '../domain/productRegister';

type SpeechWindow = Pick<Window, 'SpeechRecognition' | 'webkitSpeechRecognition'>;

function constructorOf(w: SpeechWindow | undefined): FacturoSpeechRecognitionConstructor | undefined {
  return w?.SpeechRecognition ?? w?.webkitSpeechRecognition;
}

/** ¿Este navegador reconoce voz? */
export function speechSupported(w: SpeechWindow | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  return typeof constructorOf(w) === 'function';
}

export interface DictationHandlers {
  /** Texto firme de esta tanda y lo que todavía se está oyendo. */
  onText: (final: string, interim: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}

/** Empieza a dictar en español de Perú; devuelve cómo detenerlo (o null si no hay reconocimiento de voz). */
export function startDictation(h: DictationHandlers, lang = 'es-PE'): { stop: () => void } | null {
  const Ctor = constructorOf(typeof window === 'undefined' ? undefined : window);
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = lang;
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  rec.onresult = (ev) => {
    const chunks: SpeechChunk[] = [];
    for (let i = 0; i < ev.results.length; i++) {
      const r = ev.results[i];
      chunks.push({ transcript: r[0]?.transcript ?? '', isFinal: r.isFinal });
    }
    const t = speechText(chunks);
    h.onText(t.final, t.interim);
  };
  rec.onerror = (ev) => {
    const msg = speechErrorText(ev.error);
    if (msg) h.onError(msg);
  };
  rec.onend = () => h.onEnd();
  try {
    rec.start();
  } catch (e) {
    h.onError(`No se pudo empezar el dictado: ${(e as Error).message}`);
    return null;
  }
  return { stop: () => rec.stop() };
}
