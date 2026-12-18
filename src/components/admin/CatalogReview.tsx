import { productLabel } from '../../domain/productProfile';
import { CATALOG_ISSUE_LABEL, catalogReview, type CatalogIssue } from '../../domain/catalogReview';
import type { Product } from '../../domain/types';

/** Admin › Productos › Revisión del catálogo (bloque 97): lo que falta completar para que reportes y márgenes salgan bien. */
export function CatalogReview({ products, onPick }: { products: Product[]; onPick: (p: Product) => void }) {
  const { rows, counts } = catalogReview(products);
  const summary = (Object.keys(counts) as CatalogIssue[]).filter((k) => counts[k] > 0).map((k) => `${counts[k]} ${CATALOG_ISSUE_LABEL[k]}`);
  return (
    <details className="bulk-prices">
      <summary>Revisión del catálogo {rows.length > 0 ? `(${rows.length} por revisar)` : '(todo en orden)'}</summary>
      {rows.length === 0 ? (
        <p className="muted">Todos los productos activos tienen costo, categoría, códigos válidos y nombres distintos.</p>
      ) : (
        <>
          <p className="muted">{summary.join(' · ')}. Toca un producto para buscarlo en la lista.</p>
          <ul className="customer-list">
            {rows.slice(0, 200).map((r) => (
              <li key={r.product.id}>
                <button type="button" className="row-button" onClick={() => onPick(r.product)}>
                  <span>
                    <strong>{productLabel(r.product)}</strong> <small className="muted">{r.product.barcode}</small>
                  </span>
                  <span>
                    {r.issues.map((i) => (
                      <span key={i} className="badge">{i === 'codigo' ? `código ${r.badCodes.join(', ')} no válido` : CATALOG_ISSUE_LABEL[i]}</span>
                    ))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
