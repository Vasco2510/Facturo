import { matchInvoiceLine, type Confidence } from './invoiceText';
import { variantClash } from './livePrices';
import { contentOf, nameScore } from './marketPrices';
import { productLabel } from './productProfile';
import { foldText } from './search';
import type { Product } from './types';

/**
 * Unir una línea del proveedor con un producto de Facturo (bloque 253), de lo más seguro a lo menos:
 *   1. código de barras GTIN/EAN (principal o alterno);
 *   2. código del proveedor ya asociado (RUC + su código → producto: lo que la persona confirmó antes);
 *   3. marca + producto + presentación (contenido normalizado: 500 ML = 0.5 LT = 500ML);
 *   4. nombre normalizado y parecido de palabras.
 * La IA (5) solo sugiere, nunca une sola. Una presentación o variante distinta nunca se une por nombre: «COCA COLA 3 L»
 * no es la de 500 ml y «COCA COLA PERSONAL» no dice cuánto trae, así que no se une sola con ninguna.
 */

export type MatchLevel = 'ean' | 'codigo-proveedor' | 'marca-presentacion' | 'nombre';

export interface LineMatch {
  product: Product;
  level: MatchLevel;
  confidence: Confidence;
  /** Por qué se unió, para mostrarlo en la línea. */
  reason: string;
}

/** Códigos que el proveedor usa para cada producto: clave `supplierCodeKey(ruc, código)` → id del producto. */
export type SupplierCodes = ReadonlyMap<string, string>;
export const supplierCodeKey = (ruc: string, code: string) => `${ruc.trim()}|${code.trim().toUpperCase()}`;

/** Palabras que nombran un tamaño sin decir cuánto: no alcanzan para saber la presentación. */
const SIZE_WORDS = ['personal', 'familiar', 'mediana', 'mediano', 'chica', 'chico', 'grande', 'mini', 'jumbo', 'litron', 'gigante'];

const isGtin = (code: string) => /^(?:\d{8}|\d{12,14})$/.test(code);

/** Presentación de un texto, con la «X» pegada separada («500MLX12» → 500 ml) y la coma decimal («0,5 LT»). */
export function presentationOf(text: string): ReturnType<typeof contentOf> {
  const t = foldText(text).replace(/(\d)\s*(ml|cc|lts?|l|grs?|g|kgs?)\s*x\s*\d+/g, '$1 $2 ');
  return contentOf(t);
}

const sizeWordsOf = (text: string) => {
  const w = new Set(foldText(text).replace(/[^a-z0-9]+/g, ' ').split(' '));
  return SIZE_WORDS.filter((s) => w.has(s));
};

/**
 * Si la línea y el producto hablan de presentaciones distintas, el motivo (para no unirlos por nombre); null si no
 * chocan. Un tamaño sin cantidad («PERSONAL») frente a un producto que no lo dice cuenta como choque.
 */
export function presentationClash(line: string, product: Product): string | null {
  const label = productLabel(product);
  const a = presentationOf(line);
  const b = presentationOf(label);
  if (a && b && (a.unit !== b.unit || Math.abs(a.amount - b.amount) > Math.max(1, b.amount * 0.02))) return `presentación distinta (${a.amount} ${a.unit} y ${b.amount} ${b.unit})`;
  const sizes = sizeWordsOf(line).filter((s) => !sizeWordsOf(label).includes(s));
  if (sizes.length) return `«${sizes[0]}» no dice cuánto trae`;
  if (variantClash(label, line)) return 'variante distinta (sabor o tipo)';
  return null;
}

export interface SupplierLine {
  code?: string;
  description: string;
}

export function matchSupplierLine(line: SupplierLine, products: Product[], opts: { supplierRuc?: string; supplierCodes?: SupplierCodes } = {}): LineMatch | null {
  // Los inactivos también cuentan: los de la plantilla esperan su primer costo.
  const all = products;
  const code = line.code?.replace(/\s+/g, '');
  if (code && isGtin(code)) {
    const p = all.find((x) => x.barcode === code || (x.altBarcodes ?? []).includes(code));
    if (p) return { product: p, level: 'ean', confidence: 'alta', reason: `código de barras ${code}` };
  }
  if (code && opts.supplierRuc && opts.supplierCodes) {
    const id = opts.supplierCodes.get(supplierCodeKey(opts.supplierRuc, code));
    const p = id ? all.find((x) => x.id === id) : undefined;
    if (p) return { product: p, level: 'codigo-proveedor', confidence: 'alta', reason: `código ${code} del proveedor, ya asociado` };
  }
  // 3. Marca + producto + presentación: la ficha dice marca y contenido, y la línea trae los dos iguales.
  const lineSize = presentationOf(line.description);
  const folded = foldText(line.description);
  let best: { p: Product; score: number } | null = null;
  let tie = false;
  if (lineSize) {
    for (const p of all) {
      if (!p.brand?.trim()) continue;
      const size = presentationOf(productLabel(p));
      if (!size || presentationClash(line.description, p)) continue;
      const brandWords = foldText(p.brand).replace(/[^a-z0-9]+/g, ' ').trim();
      if (!brandWords || !folded.replace(/[^a-z0-9]+/g, ' ').includes(brandWords)) continue;
      const score = nameScore(productLabel(p), line.description);
      if (score < 0.5) continue;
      if (!best || score > best.score) {
        best = { p, score };
        tie = false;
      } else if (score === best.score) tie = true;
    }
  }
  if (best && !tie) return { product: best.p, level: 'marca-presentacion', confidence: 'alta', reason: `marca ${best.p.brand} y ${lineSize!.amount} ${lineSize!.unit}` };
  // 4. Nombre: la regla de siempre, pero nunca con una presentación o variante distinta.
  const byName = matchInvoiceLine({ code, description: line.description }, all.map((p) => (p.active ? p : { ...p, active: true })));
  if (byName) {
    const p = all.find((x) => x.id === byName.product.id) ?? byName.product;
    if (!presentationClash(line.description, p)) return { product: p, level: 'nombre', confidence: byName.confidence, reason: 'nombre parecido' };
  }
  return null;
}
