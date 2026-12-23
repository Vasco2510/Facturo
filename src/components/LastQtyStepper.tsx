import { useState } from 'react';
import { lineTotal } from '../domain/cart';
import { formatPEN } from '../domain/money';
import { QUICK_AMOUNTS, qtyLabel, stepQty } from '../domain/quickQty';
import type { CartLine } from '../domain/types';

/**
 * Cantidad del último producto leído (bloque 222): ▼ cantidad ▲ siempre a la vista y, plegados detrás de «Más», los
 * atajos 5 y 10. Así 5 cajas iguales = una lectura + «5», sin pasar el producto 5 veces. Botones de 44 px para el dedo.
 */
export function LastQtyStepper({ line, onSet, compact = false }: { line: CartLine; onSet: (qty: number) => void; compact?: boolean }) {
  const [more, setMore] = useState(false);
  const q = line.quantity;
  return (
    <div className={`last-qty${compact ? ' compact' : ''}`} role="group" aria-label={`Cantidad de ${line.name}`}>
      <span className="last-qty-name">
        <small className="muted">Último leído</small>
        <strong>{line.name}</strong>
        <small>{formatPEN(line.unitPriceCents)} c/u · {formatPEN(lineTotal(line))}</small>
      </span>
      <span className="last-qty-step">
        <button type="button" aria-label={`Restar uno de ${line.name}`} disabled={q <= 1} onClick={() => onSet(stepQty(q, -1))}>▼</button>
        <output aria-live="polite" aria-label={qtyLabel(line.name, q)}>{q}</output>
        <button type="button" aria-label={`Sumar uno de ${line.name}`} onClick={() => onSet(stepQty(q, 1))}>▲</button>
      </span>
      {more ? (
        <span className="last-qty-quick">
          {QUICK_AMOUNTS.map((n) => (
            <button key={n} type="button" className={q === n ? 'selected' : ''} aria-pressed={q === n} onClick={() => { onSet(n); setMore(false); }}>
              {n}
            </button>
          ))}
        </span>
      ) : (
        <button type="button" className="link" aria-expanded={false} onClick={() => setMore(true)}>Más</button>
      )}
    </div>
  );
}
