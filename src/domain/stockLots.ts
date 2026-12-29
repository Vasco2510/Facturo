import { productCost } from './margin';
import type { Cents, Product, StockMovement } from './types';

/**
 * Lotes de stock (bloque 161). Un lote es lo que entró junto (una recepción, con o sin fecha de vencimiento) y lo
 * que queda de eso. No se guardan aparte: se reconstruyen repasando los movimientos en orden, así funcionan igual en
 * los dos backends y con los datos viejos (la «migración» desde las fechas de recepción es el propio repaso).
 *
 * Reglas del repaso, por producto:
 * - Lo que había antes del primer movimiento es el lote «anterior» (sin fecha): es lo más viejo y sale primero.
 * - Cada recepción abre un lote con su fecha de vencimiento (si se anotó).
 * - Una salida (venta, merma, conteo a la baja, devolución a proveedor) descuenta del lote que vence primero
 *   (FEFO): «anterior» → con fecha, de la más próxima a la más lejana → sin fecha, del más antiguo al más nuevo.
 *   Una merma «vencido» descuenta primero de los lotes con fecha (es lo que se está retirando).
 * - Una anulación o devolución de una venta vuelve a los lotes de los que salió esa venta (el de fecha más lejana
 *   primero); lo que sobre, y cualquier otro ingreso que no sea recepción (conteo al alza), abre un lote «ajuste».
 * - Al final se cuadra con el stock real del producto (importaciones y cambios sin movimiento): si falta, se agrega
 *   al lote «anterior»; si sobra, se descuenta como una venta.
 */

export type LotSource = 'anterior' | 'recepcion' | 'ajuste';

export interface StockLot {
  id: string;
  productId: string;
  source: LotSource;
  /** AAAA-MM-DD. Sin fecha = no vence o no se anotó. */
  expiresOn?: string;
  /** ISO del ingreso (para «anterior», el primer movimiento o vacío si no hay ninguno). */
  receivedAt: string;
  receivedQty: number;
  remainingQty: number;
  receiptId?: string;
  supplier?: string;
  document?: string;
  purchaseDocId?: string;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const EPS = 1e-9;

/** Orden en que se descuenta (FEFO). `datedFirst` = merma por vencido. */
function drawOrder(a: StockLot, b: StockLot, datedFirst = false): number {
  const rank = (l: StockLot) => (datedFirst ? (l.expiresOn ? 0 : l.source === 'anterior' ? 1 : 2) : l.source === 'anterior' ? 0 : l.expiresOn ? 1 : 2);
  const r = rank(a) - rank(b);
  if (r) return r;
  if (a.expiresOn && b.expiresOn && a.expiresOn !== b.expiresOn) return a.expiresOn < b.expiresOn ? -1 : 1;
  return a.receivedAt < b.receivedAt ? -1 : a.receivedAt > b.receivedAt ? 1 : 0;
}

interface Draw { lot: StockLot; qty: number }

/** Descuenta `qty` de los lotes en orden FEFO; devuelve de qué lotes salió. Lo que no alcanza se pierde (stock negativo). */
function draw(lots: StockLot[], qty: number, datedFirst = false): Draw[] {
  const out: Draw[] = [];
  let left = qty;
  for (const lot of [...lots].sort((a, b) => drawOrder(a, b, datedFirst))) {
    if (left <= EPS) break;
    if (lot.remainingQty <= EPS) continue;
    const take = round3(Math.min(lot.remainingQty, left));
    lot.remainingQty = round3(lot.remainingQty - take);
    left = round3(left - take);
    out.push({ lot, qty: take });
  }
  return out;
}

function byTime(movements: StockMovement[]): StockMovement[] {
  return movements
    .map((m, i) => ({ m, i }))
    .sort((a, b) => (a.m.createdAt < b.m.createdAt ? -1 : a.m.createdAt > b.m.createdAt ? 1 : a.i - b.i))
    .map((x) => x.m);
}

/** Lotes de un producto con lo que queda de cada uno (incluye los ya agotados si `keepEmpty`). */
export function productLots(product: Product, movements: StockMovement[], opts: { keepEmpty?: boolean } = {}): StockLot[] {
  const moves = byTime(movements.filter((m) => m.productId === product.id));
  const lots: StockLot[] = [];
  const first = moves[0];
  const openingQty = first ? round3(first.stockAfter - first.quantity) : 0;
  const opening: StockLot = { id: `${product.id}:anterior`, productId: product.id, source: 'anterior', receivedAt: first?.createdAt ?? '', receivedQty: Math.max(0, openingQty), remainingQty: Math.max(0, openingQty) };
  lots.push(opening);
  /** De qué lotes salió cada venta (para anulaciones y devoluciones). */
  const fromSale = new Map<string, Draw[]>();

  for (const m of moves) {
    if (m.quantity < 0) {
      const taken = draw(lots, -m.quantity, m.waste?.reason === 'vencido');
      if (m.saleId) fromSale.set(m.saleId, [...(fromSale.get(m.saleId) ?? []), ...taken]);
      continue;
    }
    if (m.quantity === 0) continue;
    if (m.type === 'purchase') {
      lots.push({
        id: m.id, productId: product.id, source: 'recepcion', receivedAt: m.createdAt, receivedQty: m.quantity, remainingQty: m.quantity,
        ...(m.expiresOn ? { expiresOn: m.expiresOn } : {}),
        ...(m.receipt ? { receiptId: m.receipt.id, supplier: m.receipt.supplier, document: m.receipt.document, purchaseDocId: m.receipt.purchaseDocId } : {}),
      });
      continue;
    }
    let left = m.quantity;
    const taken = m.saleId ? fromSale.get(m.saleId) : undefined;
    if (taken) {
      // Vuelve primero al lote de fecha más lejana: es el que más tiempo aguanta en el estante.
      for (const d of [...taken].sort((a, b) => -drawOrder(a.lot, b.lot))) {
        if (left <= EPS) break;
        const back = round3(Math.min(d.qty, left));
        if (back <= EPS) continue;
        d.lot.remainingQty = round3(d.lot.remainingQty + back);
        d.qty = round3(d.qty - back);
        left = round3(left - back);
      }
    }
    if (left > EPS) lots.push({ id: m.id, productId: product.id, source: 'ajuste', receivedAt: m.createdAt, receivedQty: left, remainingQty: left });
  }

  // Cuadrar con el stock real.
  const total = round3(lots.reduce((s, l) => s + l.remainingQty, 0));
  const stock = Math.max(0, product.stock);
  if (stock > total + EPS) {
    const add = round3(stock - total);
    opening.remainingQty = round3(opening.remainingQty + add);
    opening.receivedQty = round3(opening.receivedQty + add);
  } else if (total > stock + EPS) {
    draw(lots, round3(total - stock));
  }
  return lots.filter((l) => opts.keepEmpty || l.remainingQty > EPS).sort((a, b) => drawOrder(a, b));
}

/** Lotes con stock de todos los productos activos. */
export function stockLots(products: Product[], movements: StockMovement[]): StockLot[] {
  const byProduct = new Map<string, StockMovement[]>();
  for (const m of movements) {
    const list = byProduct.get(m.productId);
    if (list) list.push(m);
    else byProduct.set(m.productId, [m]);
  }
  return products.filter((p) => p.active).flatMap((p) => productLots(p, byProduct.get(p.id) ?? []));
}

/** Valor a costo de lo que queda de un lote (sin costo conocido = undefined). */
export function lotValueCents(lot: StockLot, products: Product[]): Cents | undefined {
  const p = products.find((x) => x.id === lot.productId);
  const cost = p ? productCost(p, products) : undefined;
  return cost == null ? undefined : Math.round(cost * lot.remainingQty);
}
