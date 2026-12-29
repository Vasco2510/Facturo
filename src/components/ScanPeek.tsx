import { useEffect, useRef, useState } from 'react';
import { repo } from '../data';
import { formatPEN } from '../domain/money';
import { productLabel } from '../domain/productProfile';
import type { Product } from '../domain/types';
import { scanFeedback } from '../scanner/feedback';
import { useScanTarget } from '../scanner/ScannerContext';
import { useBackClose } from '../session/backStack';
import { Ico } from './Ico';

/**
 * Consulta de precio (bloque 268): el lector se usó en una pantalla que no escanea (Inicio, Finanzas, Equipo…). En vez
 * de perder el código, se muestra qué producto es, su precio y su stock, con «Vender» para llevarlo a la Caja. Otro
 * código con la consulta abierta la reemplaza.
 */
export function ScanPeek({ code, onSell, onClose }: { code: string; onSell?: (code: string) => void; onClose: () => void }) {
  const [shown, setShown] = useState(code);
  // Lo encontrado para cada código; mientras no llega el del código mostrado, «Buscando…».
  const [result, setResult] = useState<{ code: string; product: Product | null } | null>(null);
  const found = result?.code === shown ? result.product : undefined;
  const closeRef = useRef<HTMLButtonElement>(null);
  useBackClose(true, onClose);
  useScanTarget(setShown);
  useEffect(() => {
    let alive = true;
    repo.findProductByBarcode(shown).then(
      (p) => {
        if (!alive) return;
        setResult({ code: shown, product: p });
        scanFeedback(!!p);
      },
      () => alive && setResult({ code: shown, product: null }),
    );
    return () => {
      alive = false;
    };
  }, [shown]);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="dialog-backdrop">
      <section className="dialog scan-peek" role="dialog" aria-modal="true" aria-labelledby="scan-peek-title">
        <h2 id="scan-peek-title">Consulta de precio</h2>
        <p className="muted">Código {shown}</p>
        {found === undefined && <p aria-live="polite">Buscando…</p>}
        {found === null && <p className="warn-text" role="status">Este código no es de ningún producto registrado.</p>}
        {found && (
          <div className="scan-peek-product" role="status">
            <strong>{productLabel(found)}</strong>
            <span className="scan-peek-price">
              {formatPEN(found.priceCents)}
              {found.unit === 'kg' ? ' /kg' : ''}
            </span>
            <span className="muted">
              Stock: {found.stock}
              {found.unit === 'kg' ? ' kg' : ''}
              {found.active ? '' : ' · inactivo (no se vende)'}
            </span>
          </div>
        )}
        <div className="row end">
          <button type="button" ref={closeRef} onClick={onClose}>
            Cerrar
          </button>
          {onSell && found !== undefined && (found === null || found.active) && (
            <button type="button" className="primary" onClick={() => onSell(shown)}>
              <Ico name="caja" /> {found ? 'Vender' : 'Ir a la Caja'}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
