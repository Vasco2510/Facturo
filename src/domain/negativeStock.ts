// Stock negativo (bloque 101): productos activos (no combos) con stock bajo cero, que suele pasar cuando se vende
// sin haber registrado el ingreso. "since" es el movimiento desde el que el stock quedó bajo cero sin volver a subir.
import type { Product, StockMovement } from './types';

export interface NegativeStockRow {
  product: Product;
  missing: number; // cuánto falta para volver a cero (en positivo)
  since: string | null; // fecha del movimiento que lo dejó bajo cero; null si no hay movimientos que lo expliquen
  movementsSince: number; // movimientos desde entonces (ventas, ajustes…)
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function negativeStock(products: Product[], movements: StockMovement[]): NegativeStockRow[] {
  const byProduct = new Map<string, StockMovement[]>();
  for (const m of movements) {
    const list = byProduct.get(m.productId);
    if (list) list.push(m);
    else byProduct.set(m.productId, [m]);
  }
  const rows: NegativeStockRow[] = [];
  for (const p of products) {
    if (!p.active || p.combo?.length || !(p.stock < 0)) continue;
    const list = (byProduct.get(p.id) ?? []).slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    let since: string | null = null;
    let count = 0;
    for (let i = list.length - 1; i >= 0 && list[i].stockAfter < 0; i--) {
      since = list[i].createdAt;
      count++;
    }
    rows.push({ product: p, missing: round3(-p.stock), since, movementsSince: count });
  }
  return rows.sort((a, b) => {
    if ((a.since == null) !== (b.since == null)) return a.since == null ? 1 : -1;
    return (a.since ?? '').localeCompare(b.since ?? '') || b.missing - a.missing || a.product.name.localeCompare(b.product.name, 'es');
  });
}
