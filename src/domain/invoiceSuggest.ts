/**
 * Bloque 262: sugerencias para unir una línea de la factura («GALL SODA FIELD 6X34G», «CERV PILSEN 630ML X12») con un
 * producto ya registrado. No reemplaza a `matchSupplierLine` (EAN, código del proveedor, marca + presentación, que unen
 * solos): propone hasta 3 candidatos con su porqué para que la persona elija con un toque.
 *
 * Cómo puntúa (0 a 1):
 * - palabras: cada palabra de la factura busca su mejor pareja en el nombre, marca, contenido y alias del producto
 *   (igual, abreviatura conocida «GALL» → galleta, o comienzo de palabra «PILS» → pilsen);
 * - tamaño: misma presentación suma; presentación distinta (`presentationClash`) descarta al candidato;
 * - marca: la marca del producto escrita en la línea suma;
 * - lo elegido antes (`intakeMemory`) y el código del proveedor o EAN ya vistos van primero.
 */
import { rememberedProduct, type IntakeMemory } from './invoiceInbox';
import { presentationClash, presentationOf, supplierCodeKey, type SupplierCodes } from './productMatch';
import { productLabel } from './productProfile';
import { foldSizes, foldText } from './search';
import type { Product } from './types';

/** Abreviaturas que se ven en las facturas de los distribuidores → la palabra del catálogo. */
export const INVOICE_ABBREVIATIONS: Record<string, string> = {
  gall: 'galleta', gallet: 'galleta', galls: 'galleta', gas: 'gaseosa', gaseo: 'gaseosa', gaseos: 'gaseosa', cerv: 'cerveza', cer: 'cerveza', cervz: 'cerveza',
  beb: 'bebida', bebid: 'bebida', det: 'detergente', deterg: 'detergente', ace: 'aceite', acei: 'aceite', az: 'azucar', azu: 'azucar', azuc: 'azucar',
  lec: 'leche', lech: 'leche', evap: 'evaporada', choc: 'chocolate', chocol: 'chocolate', merm: 'mermelada', fid: 'fideo', fide: 'fideo', shamp: 'shampoo',
  sham: 'shampoo', jab: 'jabon', pap: 'papel', hig: 'higienico', arr: 'arroz', yog: 'yogurt', mant: 'mantequilla', marg: 'margarina', caf: 'cafe',
  refr: 'refresco', ref: 'refresco', atun: 'atun', sard: 'sardina', cond: 'condimento', mayo: 'mayonesa', mayon: 'mayonesa', ketch: 'ketchup',
  suav: 'suavizante', lej: 'lejia', desod: 'desodorante', pañ: 'pañal', toall: 'toalla', serv: 'servilleta', avena: 'avena', harin: 'harina',
  pisc: 'pisco', ron: 'ron', vod: 'vodka', whis: 'whisky', whisk: 'whisky', vin: 'vino', tto: 'tinto', bco: 'blanco', energ: 'energizante',
  hidrat: 'hidratante', choclo: 'choclo', mzna: 'manzana', fres: 'fresa', nar: 'naranja', limon: 'limon', vain: 'vainilla',
};

/** Palabras que no dicen qué producto es (unidades de empaque, conectores). */
const STOP = new Set(['x', 'de', 'del', 'con', 'la', 'el', 'en', 'pq', 'paq', 'cj', 'cja', 'caja', 'und', 'unid', 'un', 'uni', 'bot', 'pk', 'pack', 'six', 'sixpack', 'dsp', 'disp', 'bls', 'bolsa', 'fco', 'frasco', 'sach', 'pza', 'niu', 'nu', 'g', 'gr', 'grs', 'kg', 'ml', 'cc', 'l', 'lt', 'lts', 'oz']);

export interface ProductSuggestion {
  productId: string;
  /** 0 a 1. */
  score: number;
  /** En palabras: «lo elegiste antes con este proveedor», «mismo tamaño (630 ml)», «marca Pilsen»… */
  reasons: string[];
}

export interface SuggestOptions {
  memory?: IntakeMemory;
  /** RUC o nombre normalizado del proveedor (`readSupplier`). */
  supplier?: string;
  supplierRuc?: string;
  /** Código de la línea (del proveedor o EAN). */
  code?: string;
  supplierCodes?: SupplierCodes;
  /** Cuántas sugerencias (3 por defecto). */
  limit?: number;
}

/** Puntaje mínimo para proponer algo por palabras. */
export const SUGGEST_MIN_SCORE = 0.35;

/** Palabras de un texto para comparar: sin tildes, sin tamaños ni números sueltos, abreviaturas ya expandidas. */
export function suggestWords(text: string, expand = true): string[] {
  const folded = foldSizes(foldText(text)).replace(/(\d)\s*x\s*\d+/g, '$1 ').replace(/\bx\s*\d+\b/g, ' ');
  const out: string[] = [];
  for (const raw of folded.split(/[^a-z0-9ñ]+/)) {
    if (!raw || STOP.has(raw) || /\d/.test(raw)) continue;
    const w = expand ? (INVOICE_ABBREVIATIONS[raw] ?? raw) : raw;
    for (const part of w.split(' ')) if (part && !out.includes(part)) out.push(part);
  }
  return out;
}

/** Qué tan bien una palabra de la factura calza con alguna del producto: 1 igual, 0.8 comienzo de palabra, 0 nada. */
function wordFit(word: string, theirs: readonly string[]): number {
  let best = 0;
  for (const w of theirs) {
    if (w === word) return 1;
    if (word.length >= 3 && w.length >= 3 && (w.startsWith(word) || word.startsWith(w))) best = Math.max(best, 0.8);
  }
  return best;
}

const productText = (p: Product) => [productLabel(p), ...(p.aliases ?? [])].join(' ');

/** Puntaje por palabras de la línea frente a un producto (0 a 1). */
export function wordScore(line: string, product: Product): number {
  const ours = suggestWords(line);
  const theirs = suggestWords(productText(product));
  if (!ours.length || !theirs.length) return 0;
  let fit = 0;
  for (const w of ours) fit += wordFit(w, theirs);
  let back = 0;
  for (const w of theirs) back += wordFit(w, ours);
  return Math.round(((fit / ours.length) * 0.6 + (back / theirs.length) * 0.4) * 100) / 100;
}

const sizeText = (s: NonNullable<ReturnType<typeof presentationOf>>) => `${s.amount} ${s.unit}`;

/**
 * Hasta `limit` productos para una línea de la factura, del más probable al menos. Los inactivos también entran (la
 * plantilla de la bodega los trae inactivos hasta tener precio), pero nunca uno que choque en presentación.
 */
export function suggestProducts(description: string, products: Product[], opts: SuggestOptions = {}): ProductSuggestion[] {
  const limit = opts.limit ?? 3;
  const byId = new Map(products.map((p) => [p.id, p]));
  const found = new Map<string, ProductSuggestion>();
  const add = (productId: string, score: number, reason: string) => {
    const prev = found.get(productId);
    if (prev) {
      prev.score = Math.max(prev.score, score);
      if (!prev.reasons.includes(reason)) prev.reasons.unshift(reason);
    } else found.set(productId, { productId, score, reasons: [reason] });
  };

  const code = opts.code?.replace(/\s+/g, '');
  if (code) {
    const byBarcode = products.find((p) => p.barcode === code || (p.altBarcodes ?? []).includes(code));
    if (byBarcode) add(byBarcode.id, 1, 'mismo código de barras');
    const bySupplierCode = opts.supplierRuc && opts.supplierCodes?.get(supplierCodeKey(opts.supplierRuc, code));
    if (bySupplierCode && byId.has(bySupplierCode)) add(bySupplierCode, 1, 'mismo código del proveedor que la vez pasada');
  }
  if (opts.memory) {
    const r = rememberedProduct(opts.memory, opts.supplier ?? '', description);
    if (r && byId.has(r.productId)) add(r.productId, r.sameSupplier ? 0.99 : 0.95, r.sameSupplier ? 'lo elegiste antes con este proveedor' : 'lo elegiste antes para esta descripción');
  }

  const lineSize = presentationOf(description);
  const lineFolded = foldText(description);
  for (const p of products) {
    if (found.has(p.id)) continue;
    if (presentationClash(description, p)) continue;
    let score = wordScore(description, p);
    if (score <= 0) continue;
    const reasons: string[] = [];
    const size = presentationOf(productLabel(p));
    if (lineSize && size) {
      score += 0.15;
      reasons.push(`mismo tamaño (${sizeText(size)})`);
    }
    const brand = p.brand ? foldText(p.brand) : '';
    if (brand.length >= 3 && lineFolded.includes(brand)) {
      score += 0.1;
      reasons.push(`marca ${p.brand}`);
    }
    if (score < SUGGEST_MIN_SCORE) continue;
    reasons.unshift(score >= 0.75 ? 'el nombre coincide' : 'el nombre se parece');
    found.set(p.id, { productId: p.id, score: Math.min(0.94, Math.round(score * 100) / 100), reasons });
  }
  return [...found.values()]
    .sort((a, b) => b.score - a.score || productLabel(byId.get(a.productId)!).localeCompare(productLabel(byId.get(b.productId)!), 'es'))
    .slice(0, limit);
}
