/**
 * Lector de código de barras «de teclado» (bloque 268): la pistola o el lector de mesa por USB escribe el código como si
 * fuera un teclado, muy rápido (unos ms entre teclas), y termina con Enter (o Tab, o nada, según cómo venga
 * programado). Este módulo es puro: recibe teclas con su hora y dice cuándo llegó un código completo. Una persona
 * escribe con 80–300 ms entre teclas, así que la velocidad separa al lector de la persona.
 *
 * El pegamento con el navegador está en `scanner/wedgeListener.ts`.
 */

/** Con qué tecla termina cada lectura (lo programa el lector; casi todos vienen con Enter). */
export type ScanSuffix = 'enter' | 'tab' | 'ninguno';

export interface ScannerSettings {
  /** Escuchar el lector en toda la app. Apagado: solo los campos de código lo reciben, como antes. */
  enabled: boolean;
  suffix: ScanSuffix;
  /** Menos caracteres que esto no es un código (EAN-8 tiene 8; los códigos internos 13). */
  minLength: number;
  /**
   * Pausa promedio máxima entre teclas del mismo código. Se acepta alguna pausa suelta de hasta el doble (el equipo se
   * trabó un instante); una persona escribe a 80–300 ms todo el tiempo.
   */
  maxGapMs: number;
  /** Sin final: el código termina cuando pasan estos ms sin teclas. */
  quietMs: number;
}

export const DEFAULT_SCANNER: ScannerSettings = { enabled: true, suffix: 'enter', minLength: 6, maxGapMs: 50, quietMs: 120 };

/** Límites de lo que se puede elegir en la configuración. */
export const SCANNER_LIMITS = { minLength: [3, 20], maxGapMs: [10, 150], quietMs: [40, 500] } as const;

/** Llave de este equipo (cada caja puede tener un lector distinto). */
export const SCANNER_KEY = 'pos-app/scanner';

const clamp = (n: unknown, [lo, hi]: readonly [number, number], dflt: number) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt;

/** Lo guardado (o nada) → configuración válida: lo desconocido toma el valor de fábrica. */
export function normalizeScanner(raw: unknown): ScannerSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof ScannerSettings, unknown>>;
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : DEFAULT_SCANNER.enabled,
    suffix: r.suffix === 'enter' || r.suffix === 'tab' || r.suffix === 'ninguno' ? r.suffix : DEFAULT_SCANNER.suffix,
    minLength: clamp(r.minLength, SCANNER_LIMITS.minLength, DEFAULT_SCANNER.minLength),
    maxGapMs: clamp(r.maxGapMs, SCANNER_LIMITS.maxGapMs, DEFAULT_SCANNER.maxGapMs),
    quietMs: clamp(r.quietMs, SCANNER_LIMITS.quietMs, DEFAULT_SCANNER.quietMs),
  };
}

export interface KeyStroke {
  /** `KeyboardEvent.key`: «7», «A», «Enter», «Tab», «Shift»… */
  key: string;
  /** Hora en ms (`event.timeStamp` o `performance.now()`). */
  at: number;
  ctrl?: boolean;
  alt?: boolean;
  meta?: boolean;
}

/** Qué hacer con la tecla. */
export type ScanStep =
  /** Tecla normal: que siga su camino. */
  | { kind: 'pasa' }
  /** Carácter que puede ser parte de un código: sigue su camino pero se recuerda. `first` = empieza una ráfaga. */
  | { kind: 'caracter'; first: boolean }
  /** Llegó un código completo con esta tecla de final: hay que frenarla (no debe «tocar» un botón). */
  | { kind: 'codigo'; code: string; chars: number; gaps: number[]; ended: 'enter' | 'tab' };

/** Teclas que no cortan la ráfaga (el lector manda Shift antes de las mayúsculas). */
const NEUTRAL = new Set(['Shift', 'CapsLock', 'NumLock', 'Unidentified', 'Dead']);

export interface WedgeDetector {
  feed(k: KeyStroke): ScanStep;
  /** Sin final: si pasó `quietMs` desde la última tecla y la ráfaga parece del lector, la entrega. */
  flush(now: number): { code: string; chars: number; gaps: number[] } | null;
  /** Ráfaga en curso (para el pegamento y las pruebas). */
  pending(): number;
  reset(): void;
}

/** ¿Pausas de lector? Promedio ≤ `maxGapMs` y ninguna más del doble. La primera tecla no tiene pausa. */
export function isMachineSpeed(gaps: readonly number[], maxGapMs: number): boolean {
  if (!gaps.length) return false;
  const mean = gaps.reduce((a, g) => a + g, 0) / gaps.length;
  return mean <= maxGapMs && gaps.every((g) => g <= maxGapMs * 2);
}

export function createWedgeDetector(settings: ScannerSettings = DEFAULT_SCANNER): WedgeDetector {
  let chars: string[] = [];
  let gaps: number[] = [];
  let last = -Infinity;
  const reset = () => {
    chars = [];
    gaps = [];
    last = -Infinity;
  };
  /**
   * Si una persona escribió justo antes de leer, sus letras lentas quedan al principio de la ráfaga: se recortan (la
   * pausa después de cada una es más larga que la de un lector).
   */
  const trimSlowStart = () => {
    let i = 0;
    while (i < gaps.length && gaps[i] > settings.maxGapMs) i++;
    if (i) {
      chars = chars.slice(i);
      gaps = gaps.slice(i);
    }
  };
  const ready = () => {
    trimSlowStart();
    return chars.length >= settings.minLength && isMachineSpeed(gaps, settings.maxGapMs);
  };
  const take = () => {
    const out = { code: chars.join(''), chars: chars.length, gaps: [...gaps] };
    reset();
    return out;
  };
  return {
    reset,
    pending: () => chars.length,
    feed(k) {
      if (k.ctrl || k.alt || k.meta) {
        reset();
        return { kind: 'pasa' };
      }
      if (NEUTRAL.has(k.key)) return { kind: 'pasa' };
      const terminator = k.key === 'Enter' ? 'enter' : k.key === 'Tab' ? 'tab' : null;
      if (terminator) {
        // El final llega poco después del último carácter; se acepta Enter siempre y Tab solo si así está programado.
        const accepts = terminator === 'enter' || settings.suffix === 'tab';
        const onTime = k.at - last <= Math.max(settings.maxGapMs * 2, 100);
        if (accepts && onTime && ready()) {
          const t = take();
          return { kind: 'codigo', ...t, ended: terminator };
        }
        reset();
        return { kind: 'pasa' };
      }
      if (k.key.length !== 1) {
        // Flechas, F2, Escape…: no son parte de un código.
        reset();
        return { kind: 'pasa' };
      }
      const first = chars.length === 0 || k.at - last > settings.maxGapMs * 2;
      if (first) {
        chars = [k.key];
        gaps = [];
      } else {
        chars.push(k.key);
        gaps.push(k.at - last);
      }
      last = k.at;
      return { kind: 'caracter', first };
    },
    flush(now) {
      if (settings.suffix !== 'ninguno' || !chars.length || now - last < settings.quietMs) return null;
      if (!ready()) {
        reset();
        return null;
      }
      return take();
    },
  };
}

/**
 * Lo que leyó el lector → el código para buscar. Se quitan espacios y caracteres de control; un lector con el idioma
 * del teclado distinto al del equipo cambia algunos signos, pero los dígitos llegan bien.
 */
export function cleanScannedCode(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
}
