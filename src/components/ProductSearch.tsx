import { productLabel } from '../domain/productProfile';
import { useEffect, useRef, useState } from 'react';
import { formatPEN } from '../domain/money';
import { searchProducts } from '../domain/search';
import type { Product } from '../domain/types';
import { repo } from '../data';
import { ProductThumb } from './ProductThumb';

/** Buscar por nombre para productos sin código legible (pan, frutas, etiqueta rota). Un toque lo agrega. */
export function ProductSearch({ onPick, onClose }: { onPick: (p: Product) => void; onClose: () => void }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    repo.listProducts().then(setProducts);
    inputRef.current?.focus();
  }, []);

  const results = searchProducts(products, query);

  return (
    <div className="card search-panel">
      <div className="row">
        <input
          ref={inputRef}
          type="search"
          aria-label="Buscar producto por nombre"
          placeholder="Buscar por nombre, categoría o código"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && results[0]) {
              onPick(results[0]);
              setQuery('');
            }
            if (e.key === 'Escape') onClose();
          }}
        />
        <button type="button" onClick={onClose}>Cerrar</button>
      </div>
      {query && (
        <ul className="results">
          {results.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => {
                  onPick(p);
                  setQuery('');
                  inputRef.current?.focus();
                }}
              >
                <ProductThumb productId={p.id} name={productLabel(p)} size="sm" />
                <span className="result-name">{productLabel(p)}{p.category ? <small className="muted"> · {p.category}</small> : null}</span>
                <strong>{formatPEN(p.priceCents)}</strong>
              </button>
            </li>
          ))}
          {results.length === 0 && <li className="muted">Sin resultados para “{query}”.</li>}
        </ul>
      )}
    </div>
  );
}
