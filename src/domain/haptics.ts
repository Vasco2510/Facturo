/**
 * Apoyo háptico (bloque 240, pedido de V45C0): el celular vibra con un patrón distinto para cada cosa, para saber qué
 * pasó sin mirar la pantalla. Patrones en ms (vibrar, pausa, vibrar…). En iPhone el navegador no deja vibrar: ahí
 * quedan el sonido y el destello.
 */
export type HapticKind = 'toque' | 'leido' | 'aviso' | 'error';

export const HAPTICS = {
  /** Un botón de la lista (+1, −1, quitar): un golpecito. */
  toque: 15,
  /** Código leído y sumado: un pulso firme. */
  leido: 70,
  /** Algo que pide atención sin ser error (código repetido, «toca otra vez para salir»): dos pulsos cortos. */
  aviso: [35, 60, 35],
  /** Error (código no registrado, peso inválido): dos pulsos largos. */
  error: [90, 50, 90],
} as const satisfies Record<HapticKind, number | readonly number[]>;

/** Vibra si el equipo lo permite. Nunca lanza. */
export function haptic(kind: HapticKind, nav: { vibrate?: (p: number | number[]) => boolean } | undefined = typeof navigator === 'undefined' ? undefined : navigator): void {
  try {
    const p: number | readonly number[] = HAPTICS[kind];
    nav?.vibrate?.(typeof p === 'number' ? p : [...p]);
  } catch {
    /* sin vibración */
  }
}
