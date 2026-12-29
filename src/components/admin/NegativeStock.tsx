import { productLabel } from '../../domain/productProfile';
import { useEffect, useState } from 'react';
import { repo } from '../../data';
import { negativeStock, type NegativeStockRow } from '../../domain/negativeStock';
import type { Product } from '../../domain/types';

/** Admin › Inventario › Conteo: productos con stock bajo cero (bloque 101). Tocar uno abre su ajuste. */
export function NegativeStock({ onPick, refresh }: { onPick: (p: Product) => void; refresh: number }) {
  const [rows, setRows] = useState<NegativeStockRow[] | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.all([repo.listProducts(), repo.listMovements(undefined, 1_000_000)]).then(([products, movements]) => {
      if (alive) setRows(negativeStock(products, movements));
    });
    return () => {
      alive = false;
    };
  }, [refresh]);
  if (!rows || rows.length === 0) return null;
  return (
    <details className="card inset negative-stock" open>
      <summary>
        Stock negativo: {rows.length === 1 ? '1 producto' : `${rows.length} productos`}
      </summary>
      <p className="muted">Se vendió más de lo que había en el sistema; suele faltar registrar un ingreso. Toca uno para contarlo y ajustarlo.</p>
      <ul className="plain">
        {rows.map((r) => (
          <li key={r.product.id}>
            <button type="button" className="link" onClick={() => onPick(r.product)}>{productLabel(r.product)}</button>
            <small className="muted">
              {' '}· faltan {r.missing} {r.product.unit}
              {r.since ? ` · desde ${new Date(r.since).toLocaleDateString('es-PE')} (${r.movementsSince} mov.)` : ' · sin movimientos que lo expliquen'}
            </small>
          </li>
        ))}
      </ul>
    </details>
  );
}
