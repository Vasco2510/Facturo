/**
 * Pitido de caja al leer un código (bloque 191). Lo puro: qué tonos suenan y si este equipo tiene el sonido encendido.
 * El sonido de un lector de supermercado es un tono agudo, corto y «cuadrado» (~2.7 kHz, ~110 ms); el error, dos
 * tonos graves. Entrada y salida de volumen de unos milisegundos para que no chasquee el parlante.
 * Preferencia del equipo (no del negocio): `localStorage` con su propia clave, como el asistente (domain/aiSettings.ts).
 */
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
  ok: { tones: [{ freq: 2730, start: 0, duration: 0.11, type: 'square' }], volume: 0.12, ramp: 0.004, vibrate: 40 },
  error: {
    tones: [
      { freq: 330, start: 0, duration: 0.14, type: 'square' },
      { freq: 247, start: 0.18, duration: 0.2, type: 'square' },
    ],
    volume: 0.12,
    ramp: 0.006,
    vibrate: [80, 40, 80],
  },
};

/** Cuánto dura el pitido completo (para no encimar dos). */
export const beepLength = (plan: BeepPlan) => Math.max(...plan.tones.map((t) => t.start + t.duration));

export const SCAN_SOUND_KEY = 'pos-app/scan-sound';

interface TextStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Encendido salvo que en este equipo se haya apagado a propósito. */
export function readScanSound(store: TextStore | null | undefined): boolean {
  try {
    return store?.getItem(SCAN_SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeScanSound(store: TextStore | null | undefined, on: boolean) {
  try {
    store?.setItem(SCAN_SOUND_KEY, on ? 'on' : 'off');
  } catch {
    /* sin almacenamiento: queda encendido */
  }
}
