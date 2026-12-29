/**
 * Volver atrás dentro de Facturo (bloque 240, pedido de V45C0): la flecha de la cabecera y el botón «atrás» del
 * celular hacen lo mismo, y nunca sacan de la app por accidente. En orden:
 *
 * 1. Si hay algo abierto encima (menú, cámara, una confirmación…), lo cierra.
 * 2. Si no, vuelve a la pantalla anterior del recorrido (como en las apps).
 * 3. Sin pantalla anterior y fuera de Inicio, va a Inicio.
 * 4. En Inicio, el primer «atrás» solo avisa «Toca atrás otra vez para salir»; un segundo dentro de
 *    `EXIT_WINDOW_MS` sí sale. Así salir sigue siendo posible, pero nunca sin querer.
 *
 * Lo puro está aquí: el recorrido de pantallas y la decisión. El navegador (history, popstate) queda en `App`.
 */

/** Un lugar de la app: Inicio, una pantalla de un módulo, o «Mi PIN». */
export type NavPlace = { kind: 'inicio' } | { kind: 'pantalla'; module: string; section: string } | { kind: 'pin' };

export const BACK_TRAIL_MAX = 30;
export const EXIT_WINDOW_MS = 2_500;

export function samePlace(a: NavPlace, b: NavPlace): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind !== 'pantalla' || (b.kind === 'pantalla' && a.module === b.module && a.section === b.section);
}

/** Anota de dónde se sale al ir a `to` (no repite el mismo lugar ni crece sin fin). */
export function leavePlace(trail: readonly NavPlace[], from: NavPlace, to: NavPlace): NavPlace[] {
  if (samePlace(from, to)) return [...trail];
  // Ir a Inicio corta el recorrido: desde Inicio «atrás» es salir, no volver a donde se estaba.
  if (to.kind === 'inicio') return [];
  const last = trail[trail.length - 1];
  const next = last && samePlace(last, from) ? [...trail] : [...trail, from];
  return next.slice(-BACK_TRAIL_MAX);
}

export type BackStep =
  | { do: 'cerrar' }
  | { do: 'ir'; place: NavPlace; trail: NavPlace[] }
  | { do: 'avisar-salida'; until: number }
  | { do: 'salir' };

export interface BackInput {
  /** Cuántas cosas abiertas hay encima de la pantalla. */
  overlays: number;
  trail: readonly NavPlace[];
  here: NavPlace;
  now: number;
  /** Hasta cuándo vale el «toca otra vez para salir» (0 = no se avisó). */
  exitArmedUntil: number;
}

export function backStep({ overlays, trail, here, now, exitArmedUntil }: BackInput): BackStep {
  if (overlays > 0) return { do: 'cerrar' };
  const rest = [...trail];
  while (rest.length) {
    const prev = rest.pop()!;
    if (!samePlace(prev, here)) return { do: 'ir', place: prev, trail: rest };
  }
  if (here.kind !== 'inicio') return { do: 'ir', place: { kind: 'inicio' }, trail: [] };
  if (now < exitArmedUntil) return { do: 'salir' };
  return { do: 'avisar-salida', until: now + EXIT_WINDOW_MS };
}

/** ¿Se muestra la flecha? Siempre que «atrás» no sea salir (fuera de Inicio o con algo abierto). */
export function showBackArrow(here: NavPlace, overlays: number): boolean {
  return overlays > 0 || here.kind !== 'inicio';
}

/**
 * Lo abierto encima de la pantalla, en orden (el último se cierra primero). Cada componente que abre algo lo anota
 * con `add` y lo borra con la función que devuelve.
 */
export interface BackStack {
  add(close: () => void): () => void;
  size(): number;
  /** Cierra lo de más arriba. false si no había nada. */
  closeTop(): boolean;
  subscribe(fn: () => void): () => void;
}

export function createBackStack(): BackStack {
  const items: { close: () => void }[] = [];
  const subs = new Set<() => void>();
  const notify = () => subs.forEach((fn) => fn());
  return {
    add(close) {
      const item = { close };
      items.push(item);
      notify();
      return () => {
        const i = items.indexOf(item);
        if (i >= 0) {
          items.splice(i, 1);
          notify();
        }
      };
    },
    size: () => items.length,
    closeTop() {
      const top = items[items.length - 1];
      if (!top) return false;
      top.close();
      return true;
    },
    subscribe(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}
