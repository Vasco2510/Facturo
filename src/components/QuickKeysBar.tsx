import { useEffect, useState } from 'react';
import { formatPEN } from '../domain/money';
import { quickButtons, type QuickButton, type QuickKey } from '../domain/quickKeys';
import { repo } from '../data';
import { ProductThumb } from './ProductThumb';

/** Teclas rápidas en la caja (bloque 75): un toque agrega el producto como si se escaneara. */
export function QuickKeysBar({ keys, onPick }: { keys: QuickKey[]; onPick: (b: QuickButton) => void }) {
  const [buttons, setButtons] = useState<QuickButton[]>([]);
  useEffect(() => {
    if (!keys.length) return setButtons([]);
    repo.listProducts().then((list) => setButtons(quickButtons(keys, list)));
  }, [keys]);
  if (!buttons.length) return null;
  return (
    <div className="quick-keys" role="group" aria-label="Teclas rápidas" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(7.5em, 1fr))', gap: '0.4em', margin: '0.5em 0' }}>
      {buttons.map((b) => (
        <button key={b.productId} type="button" onClick={() => onPick(b)} title={b.text}>
          <ProductThumb productId={b.productId} name={b.text} size="sm" />
          <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.text}</strong>
          <small className="muted">
            {formatPEN(b.priceCents)}
            {b.unit === 'kg' ? ' el kg' : ''}
          </small>
        </button>
      ))}
    </div>
  );
}
