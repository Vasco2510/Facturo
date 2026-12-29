/**
 * Lo abierto encima de la pantalla (bloque 240): menú, cámara, confirmaciones. El botón «atrás» del celular y la flecha
 * de la cabecera cierran primero lo de más arriba (`domain/backNav.ts`). Cada componente lo anota con `useBackClose`.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createBackStack } from '../domain/backNav';

export const backStack = createBackStack();

/** Mientras `open` sea true, «atrás» llama a `close` (si es lo de más arriba). */
export function useBackClose(open: boolean, close: () => void): void {
  const ref = useRef(close);
  ref.current = close;
  useEffect(() => {
    if (!open) return;
    return backStack.add(() => ref.current());
  }, [open]);
}

/** Cuántas cosas hay abiertas encima (para mostrar la flecha). */
export function useOverlayCount(): number {
  return useSyncExternalStore(backStack.subscribe, backStack.size, () => 0);
}
