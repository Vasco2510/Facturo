/**
 * Movimiento al cambiar de sección (bloque 236): la pantalla nueva entra desde abajo si se va «hacia adelante»
 * (un módulo o pantalla que está más a la derecha / más abajo en el menú) y desde arriba si se vuelve. Rápido
 * (200 ms) pero se nota hacia dónde se va. Con «reducir movimiento» no se anima (styles.css).
 */
export type NavDirection = 'abajo' | 'arriba' | 'igual';

/** Posición de un lugar de la app: Inicio = 0, luego los módulos en orden y, dentro, sus pantallas. */
export function navPosition(order: readonly { id: string; sections: readonly { id: string }[] }[], module: string, section?: string): number {
  if (module === 'inicio') return 0;
  const m = order.findIndex((x) => x.id === module);
  if (m < 0) return 0;
  const s = Math.max(0, order[m].sections.findIndex((x) => x.id === section));
  return (m + 1) * 100 + s;
}

export function navDirection(from: number, to: number): NavDirection {
  return to > from ? 'abajo' : to < from ? 'arriba' : 'igual';
}
