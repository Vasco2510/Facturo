import { productLabel } from '../../domain/productProfile';
import { useEffect, useState } from 'react';
import { localDayKey } from '../../domain/closing';
import { formatPEN } from '../../domain/money';
import { priceChangeReport, priceChangesToCsv, priceChangeSummary } from '../../domain/priceChanges';
import type { PriceChange, Product } from '../../domain/types';
import { repo } from '../../data';
import { downloadText } from '../../export/download';

const daysAgo = (n: number) => localDayKey(new Date(Date.now() - n * 86_400_000).toISOString());

/** Admin › Productos › Cambios de precio (bloque 83): quién cambió qué precio y cuándo, con CSV. */
export function PriceChangesReport({ products }: { products: Product[] }) {
  const [open, setOpen] = useState(false);
  const [changes, setChanges] = useState<PriceChange[] | null>(null);
  const [from, setFrom] = useState(() => daysAgo(29));
  const [to, setTo] = useState(() => daysAgo(0));
  const [productId, setProductId] = useState('');

  useEffect(() => {
    if (open) void repo.listAllPriceChanges().then(setChanges);
  }, [open, products]);

  const rows = changes && from <= to ? priceChangeReport(changes, products, { from, to, productId: productId || undefined }) : [];
  const sum = priceChangeSummary(rows);
  const sorted = [...products].sort((a, b) => a.name.localeCompare(b.name, 'es'));

  return (
    <details className="bulk-prices" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>Cambios de precio</summary>
      <div className="row wrap">
        <label>Desde <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>Hasta <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <select aria-label="Producto" value={productId} onChange={(e) => setProductId(e.target.value)}>
          <option value="">Todos los productos</option>
          {sorted.map((p) => <option key={p.id} value={p.id}>{productLabel(p)}</option>)}
        </select>
        <button type="button" disabled={!rows.length} onClick={() => downloadText(`cambios_precio_${from}_${to}.csv`, priceChangesToCsv(rows))}>Exportar CSV</button>
      </div>
      {from > to && <p className="error">La fecha "desde" es posterior a "hasta".</p>}
      {changes && from <= to && (rows.length === 0 ? <p className="muted">No hubo cambios de precio en esas fechas.</p> : (
        <>
          <p className="muted">
            {sum.count} cambio{sum.count === 1 ? '' : 's'} en {sum.products} producto{sum.products === 1 ? '' : 's'}: {sum.ups} subida{sum.ups === 1 ? '' : 's'} y {sum.downs} bajada{sum.downs === 1 ? '' : 's'}.
          </p>
          <div className="scroll">
            <table>
              <thead><tr><th>Cuándo</th><th>Producto</th><th>Antes</th><th>Después</th><th>Cambio</th><th>Quién</th></tr></thead>
              <tbody>
                {rows.slice(0, 200).map((r) => (
                  <tr key={r.id}>
                    <td>{new Date(r.createdAt).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' })}</td>
                    <td>{r.name}</td>
                    <td>{formatPEN(r.oldPriceCents)}</td>
                    <td>{formatPEN(r.newPriceCents)}</td>
                    <td className={r.newPriceCents > r.oldPriceCents ? 'ok' : 'error'}>{r.changePct == null ? '—' : `${r.changePct > 0 ? '+' : ''}${r.changePct}%`}</td>
                    <td>{r.user}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > 200 && <p className="muted">Se muestran los 200 más nuevos; el CSV trae los {rows.length}.</p>}
        </>
      ))}
    </details>
  );
}
