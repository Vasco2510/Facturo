import { useEffect, useState } from 'react';
import { onUpdateReady } from '../pwa/register';

/** Hay una versión nueva de la app: se aplica cuando el cajero quiera (el carrito en curso se conserva). */
export function UpdateBanner() {
  const [apply, setApply] = useState<(() => void) | null>(null);
  useEffect(() => onUpdateReady((a) => setApply(() => a)), []);
  if (!apply) return null;
  return (
    <div className="update-banner row">
      <span className="grow">Hay una versión nueva de la app. La venta en curso no se pierde.</span>
      <button type="button" onClick={apply}>Actualizar ahora</button>
      <button type="button" className="link" onClick={() => setApply(null)}>Más tarde</button>
    </div>
  );
}
