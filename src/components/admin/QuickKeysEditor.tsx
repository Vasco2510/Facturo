import { productLabel, labelOrId } from '../../domain/productProfile';
import { useEffect, useState } from 'react';
import { MAX_QUICK_KEYS, MAX_QUICK_LABEL, moveQuickKey, type QuickKey } from '../../domain/quickKeys';
import { formatPEN } from '../../domain/money';
import type { Product } from '../../domain/types';
import { repo } from '../../data';

/** Teclas rápidas de la caja (bloque 75): producto, texto corto opcional y orden. */
export function QuickKeysEditor({ value, onChange }: { value: QuickKey[]; onChange: (keys: QuickKey[]) => void }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [adding, setAdding] = useState('');
  useEffect(() => {
    repo.listProducts().then((list) => setProducts(list.filter((p) => p.active).sort((a, b) => a.name.localeCompare(b.name, 'es'))));
  }, []);
  const name = (id: string) => labelOrId(products.find((p) => p.id === id), 'Producto inactivo o borrado');
  const free = products.filter((p) => !value.some((k) => k.productId === p.id));

  return (
    <div className="card inset">
      <p className="muted">
        Botones en la caja para productos sin código (pan, bolsas) o los que más vendes. Hasta {MAX_QUICK_KEYS}; un producto por kg pide el peso.
      </p>
      {value.map((k, i) => (
        <div className="row" key={k.productId}>
          <span style={{ flex: 1 }}>{name(k.productId)}</span>
          <input
            aria-label={`Texto del botón de ${name(k.productId)}`}
            placeholder="Texto (opcional)"
            maxLength={MAX_QUICK_LABEL}
            style={{ width: '9em' }}
            value={k.label ?? ''}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
          />
          <button type="button" aria-label="Mover antes" disabled={i === 0} onClick={() => onChange(moveQuickKey(value, i, -1))}>
            ↑
          </button>
          <button type="button" aria-label="Mover después" disabled={i === value.length - 1} onClick={() => onChange(moveQuickKey(value, i, 1))}>
            ↓
          </button>
          <button type="button" aria-label={`Quitar ${name(k.productId)}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>
            ✕
          </button>
        </div>
      ))}
      {value.length < MAX_QUICK_KEYS && (
        <div className="row">
          <select aria-label="Producto para una tecla rápida" value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">Agregar producto…</option>
            {free.map((p) => (
              <option key={p.id} value={p.id}>
                {productLabel(p)} ({formatPEN(p.priceCents)}
                {p.unit === 'kg' ? ' el kg' : ''})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!adding}
            onClick={() => {
              onChange([...value, { productId: adding }]);
              setAdding('');
            }}
          >
            Agregar
          </button>
        </div>
      )}
    </div>
  );
}
