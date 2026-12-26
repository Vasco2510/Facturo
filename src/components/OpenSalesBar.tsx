import { useState } from 'react';
import { formatPEN } from '../domain/money';
import type { SaleChip } from '../domain/openSales';
import { Ico } from './Ico';

/**
 * Bloque 259: barrita mínima arriba de la Caja cuando hay más de un cliente a la vez. Un toque en un cliente lo
 * atiende (su lista pasa al carrito y la de ahora queda guardada); la flecha despliega la lista de cada uno.
 */
export function OpenSalesBar({
  chips,
  onSwitch,
  onRename,
  onDiscard,
}: {
  chips: SaleChip[];
  onSwitch: (id: string) => void;
  onRename: (id: string) => void;
  onDiscard: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <nav className={expanded ? 'open-sales expanded' : 'open-sales'} aria-label="Clientes que se atienden a la vez">
      <div className="open-sales-row">
        {chips.map((c) => (
          <button
            key={c.id}
            type="button"
            className={c.active ? 'sale-chip active' : 'sale-chip'}
            aria-current={c.active ? 'true' : undefined}
            title={c.active ? 'Cliente que atiendes ahora' : `Atender a «${c.label}»`}
            onClick={() => (c.active ? setExpanded((v) => !v) : onSwitch(c.id))}
          >
            <span className="sale-chip-name">{c.label}</span>
            <small>{c.items ? `${c.items} · ${formatPEN(c.totalCents)}` : 'sin productos'}</small>
          </button>
        ))}
        <button
          type="button"
          className="open-sales-toggle"
          aria-expanded={expanded}
          aria-controls="open-sales-detail"
          aria-label={expanded ? 'Ocultar la lista de cada cliente' : 'Ver la lista de cada cliente'}
          onClick={() => setExpanded((v) => !v)}
        >
          <Ico name="siguiente" />
        </button>
      </div>
      {expanded && (
        <ul className="open-sales-detail" id="open-sales-detail">
          {chips.map((c) => (
            <li key={c.id} className={c.active ? 'active' : ''}>
              <div className="open-sales-head">
                <strong>{c.label}</strong>
                <span className="muted">{c.active ? 'atendiendo' : `${c.items} art. · ${formatPEN(c.totalCents)}`}</span>
              </div>
              {c.lines.length ? (
                <p className="open-sales-lines">{c.lines.map((l) => `${l.unit === 'kg' ? `${l.quantity} kg` : `${l.quantity} ×`} ${l.name}`).join(' · ')}</p>
              ) : (
                <p className="muted open-sales-lines">Sin productos todavía.</p>
              )}
              <div className="row">
                {!c.active && <button type="button" className="primary" onClick={() => { setExpanded(false); onSwitch(c.id); }}>Atender</button>}
                <button type="button" onClick={() => onRename(c.id)}>{c.named ? 'Cambiar nombre' : 'Ponerle nombre'}</button>
                {!c.active && <button type="button" className="link" onClick={() => onDiscard(c.id)}>Descartar</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
