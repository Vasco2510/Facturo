/**
 * Lector de código de barras «de teclado» (bloque 268): la pistola o el lector de mesa por USB escribe el código como si
 * fuera un teclado, muy rápido (unos ms entre teclas), y termina con Enter (o Tab, o nada, según cómo venga
 * programado). Este módulo es puro: recibe teclas con su hora y dice cuándo llegó un código completo. Una persona
 * escribe con 80–300 ms entre teclas, así que la velocidad separa al lector de la persona.
 *
 * El pegamento con el navegador está en `scanner/wedgeListener.ts`.
 */
import { isValidGS1 } from './barcode';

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
    let slow = 0;
    while (slow < gaps.length && gaps[slow] > settings.maxGapMs) slow++;
    if (!slow) return;
    // Por el tiempo no se distingue la última letra de la persona de un primer dígito del lector que llegó tarde (el
    // equipo se trabó): si algún corte deja un código de producto válido, se usa ese; si no, se recortan todas.
    let cut = slow;
    for (let c = 0; c < slow; c++) {
      if (isValidGS1(chars.slice(c).join(''))) {
        cut = c;
        break;
      }
    }
    chars = chars.slice(cut);
    gaps = gaps.slice(cut);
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

// ---- Probar el lector (bloque 269) ----

export interface ScannerDiagnosis {
  /** Lo que llegó, ya limpio. */
  code: string;
  /** Con qué terminó la lectura. */
  ended: ScanSuffix;
  chars: number;
  /** Pausas entre teclas, en ms (redondeadas). */
  meanGapMs: number;
  maxGapMs: number;
  /** ¿Lo distingue de una persona con la configuración actual? */
  recognized: boolean;
  /** Código de barras de producto (EAN/UPC) con su dígito de control bien. */
  validGtin: boolean;
  /** Avisos para la persona, en orden de importancia. */
  notes: string[];
  /** Cambios recomendados (vacío = la configuración ya sirve). */
  suggest: Partial<ScannerSettings>;
}

/** Signos que delatan un lector programado con otro idioma de teclado (en español «-» sale como «'», etc.). */
const LAYOUT_SUSPECTS = /[ñÑ¿¡'´¨çÇºª°§]/;

/**
 * Lo que mandó el lector en la prueba → qué terminó, qué tan rápido, si el código es válido y qué cambiar. Recibe las
 * teclas tal como llegaron (con la de final, si hubo).
 */
export function diagnoseScan(keys: readonly KeyStroke[], settings: ScannerSettings): ScannerDiagnosis | null {
  const printable = keys.filter((k) => k.key.length === 1 && !k.ctrl && !k.alt && !k.meta);
  if (!printable.length) return null;
  const endKey = keys.find((k) => k.key === 'Enter' || k.key === 'Tab');
  const ended: ScanSuffix = endKey?.key === 'Enter' ? 'enter' : endKey?.key === 'Tab' ? 'tab' : 'ninguno';
  const gaps = printable.slice(1).map((k, i) => k.at - printable[i].at);
  const meanGapMs = gaps.length ? Math.round(gaps.reduce((a, g) => a + g, 0) / gaps.length) : 0;
  const maxGapMs = gaps.length ? Math.round(Math.max(...gaps)) : 0;
  const code = cleanScannedCode(printable.map((k) => k.key).join(''));
  const validGtin = /^(\d{8}|\d{12,14})$/.test(code) && isValidGS1(code);
  const notes: string[] = [];
  const suggest: Partial<ScannerSettings> = {};

  const fast = gaps.length > 0 && isMachineSpeed(gaps, settings.maxGapMs);
  if (!gaps.length) notes.push('Llegó un solo carácter: vuelve a leer un código de barras completo.');
  else if (meanGapMs > 150) notes.push(`Llegó a ${meanGapMs} ms entre teclas: parece escrito a mano. Lee el código con el lector.`);
  else if (!fast) {
    // Más lento que lo configurado (equipo lento o lector en modo «lento»): se sugiere un margen mayor.
    const want = Math.min(SCANNER_LIMITS.maxGapMs[1], Math.max(Math.ceil(meanGapMs * 1.5), Math.ceil(maxGapMs / 2) + 5));
    suggest.maxGapMs = want;
    notes.push(`El lector mandó ${meanGapMs} ms entre teclas (máx. ${maxGapMs}): sube el margen a ${want} ms para que lo reconozca.`);
  }

  if (ended !== settings.suffix) {
    if (ended === 'enter') suggest.suffix = 'enter';
    else if (ended === 'tab') {
      suggest.suffix = 'tab';
      notes.push('El lector termina con Tab: se recomienda elegir «Tab» (o programarlo para que termine con Enter).');
    } else {
      suggest.suffix = 'ninguno';
      notes.push('El lector no manda tecla de final: elige «Sin final» o prográmalo para que termine con Enter (lo mejor).');
    }
  }
  if (code.length < settings.minLength) {
    const want = Math.max(SCANNER_LIMITS.minLength[0], code.length);
    if (code.length >= SCANNER_LIMITS.minLength[0]) suggest.minLength = want;
    notes.push(`El código tiene ${code.length} caracteres y el mínimo es ${settings.minLength}: baja el mínimo a ${want} si tus códigos son así de cortos.`);
  }
  if (LAYOUT_SUSPECTS.test(code)) {
    notes.push('Llegaron signos raros (ñ, ¿, comillas…): el lector está con otro idioma de teclado. Prográmalo en «Español (Latinoamérica)» o el idioma de esta PC, o usa solo códigos numéricos.');
  }
  if (/[a-z]/.test(code) && /[A-Z]/.test(code) && /^[A-Za-z0-9]+$/.test(code) && !validGtin) {
    notes.push('Si el código impreso es todo en mayúsculas y llegó mezclado, revisa que Bloq Mayús esté apagado.');
  }
  if (/^\d+$/.test(code) && (code.length === 8 || code.length >= 12) && !validGtin) {
    notes.push('El dígito de control no cuadra: vuelve a leerlo (si se repite, el código impreso puede estar dañado).');
  }

  const after = normalizeScanner({ ...settings, ...suggest });
  const recognized = code.length >= after.minLength && gaps.length > 0 && isMachineSpeed(gaps, after.maxGapMs);
  if (!notes.length) notes.push(validGtin ? 'Todo bien: el lector funciona con esta configuración.' : 'El lector funciona con esta configuración.');
  return { code, ended, chars: printable.length, meanGapMs, maxGapMs, recognized, validGtin, notes, suggest };
}
