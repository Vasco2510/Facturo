// Bloque 218: lo mínimo del modo demo que necesita la app al arrancar. La historia ficticia está en demo.ts (se baja
// aparte, con import(), solo en la demo).

/** PIN de los usuarios del demo (se muestra en el aviso de la demo). */
export const DEMO_PIN = '123456';
export const DEMO_USERS = { owner: 'Dueño', seller: 'Rosa' } as const;

/** Reloj que se puede fijar mientras se carga la historia y luego vuelve a la hora real. */
export interface DemoClock {
  now(): Date;
  set(d: Date | null): void;
}

export function createDemoClock(): DemoClock {
  let fixed: Date | null = null;
  return { now: () => (fixed ? new Date(fixed) : new Date()), set: (d) => (fixed = d ? new Date(d) : null) };
}
