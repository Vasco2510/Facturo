import { productLabel } from '../../domain/productProfile';
import {
  CATALOG_ISSUE_LABEL,
  catalogReview,
  ISSUE_HELP,
  ISSUE_LEVEL,
  issuesByPerson,
  LEVEL_LABEL,
  levelCounts,
  type CatalogIssue,
  type CatalogReviewRow,
  type IssueLevel,
} from '../../domain/catalogReview';
import type { Product } from '../../domain/types';

/** Llave de sessionStorage: el aviso de la cabecera pide abrir la revisión al llegar a Productos (bloque 194). */
export const OPEN_REVIEW_KEY = 'pos-app/open-review';

const LEVELS: IssueLevel[] = ['impide', 'reportes', 'recomendado'];
const SHOW = 200;

function Rows({ rows, onPick }: { rows: CatalogReviewRow[]; onPick: (p: Product) => void }) {
  return (
    <ul className="customer-list">
      {rows.slice(0, SHOW).map((r) => (
        <li key={r.product.id}>
          <button type="button" className="row-button" onClick={() => onPick(r.product)}>
            <span>
              <strong>{productLabel(r.product)}</strong> <small className="muted">{r.product.barcode}</small>
              {r.product.audit?.createdBy && <small className="muted"> · lo registró {r.product.audit.createdBy}</small>}
            </span>
            <span>
              {r.issues.map((i) => (
                <span key={i} className={`badge level-${ISSUE_LEVEL[i]}`} title={ISSUE_HELP[i]}>
                  {i === 'codigo' ? `código ${r.badCodes.join(', ')} no válido` : CATALOG_ISSUE_LABEL[i]}
                </span>
              ))}
            </span>
          </button>
        </li>
      ))}
      {rows.length > SHOW && <li className="muted">…y {rows.length - SHOW} más.</li>}
    </ul>
  );
}

/**
 * Vitrina › Productos › Revisión del catálogo (bloque 97, ampliada en el 194): lo que falta completar, agrupado por
 * peso (impide vender / daña reportes / recomendado), con qué hacer y quién registró cada producto.
 */
export function CatalogReview({ products, onPick, open }: { products: Product[]; onPick: (p: Product) => void; open?: boolean }) {
  const { rows, counts } = catalogReview(products);
  const byLevel = levelCounts(rows);
  const urgent = byLevel.impide + byLevel.reportes;
  const people = issuesByPerson(rows).filter((p) => p.urgent > 0);
  return (
    <details className="bulk-prices catalog-review" id="catalog-review" open={open}>
      <summary>
        Revisión del catálogo{' '}
        {rows.length === 0 ? '(todo en orden)' : urgent > 0 ? `(${urgent} por completar${byLevel.recomendado ? `, ${byLevel.recomendado} con sugerencias` : ''})` : `(${byLevel.recomendado} con sugerencias)`}
      </summary>
      {rows.length === 0 ? (
        <p className="muted">Todos los productos activos tienen precio, costo, categoría, proveedor, ficha y códigos válidos.</p>
      ) : (
        <>
          <p className="muted">Empieza por lo que impide vender. Toca un producto para buscarlo en la lista y abrir su ficha.</p>
          {people.length > 0 && (
            <p className="muted">Por completar según quién los registró: {people.map((p) => `${p.user} ${p.urgent}`).join(' · ')}</p>
          )}
          {LEVELS.map((level) => {
            const list = rows.filter((r) => r.level === level);
            if (!list.length) return null;
            const kinds = (Object.keys(counts) as CatalogIssue[]).filter((k) => ISSUE_LEVEL[k] === level && counts[k] > 0);
            const body = (
              <>
                <ul className="plain review-help">
                  {kinds.map((k) => <li key={k}><small><strong>{counts[k]} {CATALOG_ISSUE_LABEL[k]}:</strong> {ISSUE_HELP[k]}</small></li>)}
                </ul>
                <Rows rows={list} onPick={onPick} />
              </>
            );
            return level === 'recomendado' ? (
              <details key={level} className="review-level">
                <summary><strong>{LEVEL_LABEL[level]}</strong> ({list.length})</summary>
                {body}
              </details>
            ) : (
              <section key={level} className={`review-level level-${level}`}>
                <h4>{LEVEL_LABEL[level]} ({list.length})</h4>
                {body}
              </section>
            );
          })}
        </>
      )}
    </details>
  );
}
