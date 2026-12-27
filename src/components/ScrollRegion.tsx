import type { ReactNode } from 'react';

/**
 * Contenedor de una tabla que se desliza de lado en pantallas angostas (bloque 210). Se puede enfocar para deslizarla
 * con el teclado (axe `scrollable-region-focusable`) y tiene nombre para el lector de pantalla.
 */
export function ScrollRegion({ label, children }: { label: string; children: ReactNode }) {
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- región con scroll: el teclado debe poder deslizarla
    <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
      {children}
    </div>
  );
}
