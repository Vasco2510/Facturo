/**
 * Pitido de caja al leer un código (bloques 191 y 220).
 * Bloque 220: por defecto suena la GRABACIÓN de una caja que consiguió el dueño (`SCAN_SAMPLE_FILE`, recortada de su
 * video: tono de 780 Hz, 135 ms); el tono sintético queda como opción «Pitido agudo» y como respaldo si la grabación
 * aún no cargó o no se pudo decodificar. Lo puro: qué tonos suenan y si este equipo tiene el sonido encendido.
 * El sonido de un lector de supermercado es un tono agudo, corto y «cuadrado» (~2.7 kHz, ~110 ms); el error, dos
 * tonos graves. Entrada y salida de volumen de unos milisegundos para que no chasquee el parlante.
 * Preferencia del equipo (no del negocio): `localStorage` con su propia clave, como el asistente (domain/aiSettings.ts).
 */
import { HAPTICS } from '../domain/haptics';

export interface Tone {
  /** Hz. */
  freq: number;
  /** Desde el inicio del pitido, en segundos. */
  start: number;
  /** Duración en segundos. */
  duration: number;
  type: 'square' | 'sine' | 'triangle';
}

export interface BeepPlan {
  tones: Tone[];
  /** Volumen máximo (0 a 1). Una onda cuadrada suena fuerte: con 0.12 basta. */
  volume: number;
  /** Subida y bajada del volumen de cada tono, en segundos. */
  ramp: number;
  /** Patrón de vibración (ms). */
  vibrate: number | number[];
}

export const BEEPS: Record<'ok' | 'error', BeepPlan> = {
  ok: { tones: [{ freq: 2730, start: 0, duration: 0.11, type: 'square' }], volume: 0.12, ramp: 0.004, vibrate: HAPTICS.leido as number },
  error: {
    tones: [
      { freq: 330, start: 0, duration: 0.14, type: 'square' },
      { freq: 247, start: 0.18, duration: 0.2, type: 'square' },
    ],
    volume: 0.12,
    ramp: 0.006,
    vibrate: [...HAPTICS.error],
  },
};

/** Cuánto dura el pitido completo (para no encimar dos). */
export const beepLength = (plan: BeepPlan) => Math.max(...plan.tones.map((t) => t.start + t.duration));

export const SCAN_SOUND_KEY = 'pos-app/scan-sound';

/** Archivo de `public/` con el pitido grabado (también va en el precache: suena sin internet). */
export const SCAN_SAMPLE_FILE = 'sounds/pitido-caja.wav';

/** Sonido elegido en este equipo. */
export type ScanSound = 'caja' | 'agudo' | 'off';

export const SCAN_SOUNDS: { id: ScanSound; label: string; help: string }[] = [
  { id: 'caja', label: 'Caja de supermercado', help: 'El pitido grabado de una caja registradora.' },
  { id: 'agudo', label: 'Pitido agudo', help: 'Un tono electrónico corto, más agudo.' },
  { id: 'off', label: 'Sin sonido', help: 'Solo vibra el celular.' },
];

/** Qué tocar para un código leído bien: la grabación si ya está lista; si no, el tono sintético. */
export function okSoundSource(choice: ScanSound, sampleReady: boolean): 'grabacion' | 'tono' | 'nada' {
  if (choice === 'off') return 'nada';
  return choice === 'caja' && sampleReady ? 'grabacion' : 'tono';
}

interface TextStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * El sonido de este equipo. Lo guardado antes del bloque 220 era 'on'/'off': 'on' (o nada) es «Caja de
 * supermercado» y 'off' sigue apagado.
 */
export function readScanSound(store: TextStore | null | undefined): ScanSound {
  try {
    const v = store?.getItem(SCAN_SOUND_KEY);
    return v === 'off' ? 'off' : v === 'agudo' ? 'agudo' : 'caja';
  } catch {
    return 'caja';
  }
}

export function writeScanSound(store: TextStore | null | undefined, sound: ScanSound) {
  try {
    store?.setItem(SCAN_SOUND_KEY, sound);
  } catch {
    /* sin almacenamiento: queda el de fábrica */
  }
}
