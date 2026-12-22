/**
 * Varios códigos por producto (bloque 46): además del código principal, un producto puede tener
 * códigos extra (el empaque con otro código, el código viejo del proveedor). Escanear cualquiera
 * encuentra el producto. Ningún código puede ser de dos productos.
 */
import { isValidGS1, normalizeBarcode } from './barcode';
import type { Product } from './types';

export const MAX_ALT_CODES = 5;
const MAX_CODE_LEN = 32;

/** Lee lo escrito en el formulario: separado por comas, punto y coma, espacios o saltos de línea. */
export function parseAltCodes(text: string): string[] {
  return text
    .split(/[,;\s]+/)
    .map((c) => normalizeBarcode(c))
    .filter(Boolean);
}

/** Limpia la lista: sin vacíos, sin repetidos y sin el código principal. Devuelve un error si algo no sirve. */
export function cleanAltCodes(main: string, alts: readonly string[] | undefined): { codes: string[] } | { error: string } {
  const out: string[] = [];
  for (const raw of alts ?? []) {
    const c = normalizeBarcode(raw);
    if (!c || c === main || out.includes(c)) continue;
    if (c.length > MAX_CODE_LEN) return { error: `El código ${c.slice(0, 12)}… es demasiado largo` };
    out.push(c);
  }
  if (out.length > MAX_ALT_CODES) return { error: `Como máximo ${MAX_ALT_CODES} códigos extra por producto` };
  return { codes: out };
}

export function productCodes(p: Pick<Product, 'barcode' | 'altBarcodes'>): string[] {
  return [p.barcode, ...(p.altBarcodes ?? [])];
}

export function hasCode(p: Pick<Product, 'barcode' | 'altBarcodes'>, code: string): boolean {
  return p.barcode === code || (p.altBarcodes?.includes(code) ?? false);
}

/** Producto (activo o no) que ya usa ese código, salvo `exceptId`. */
export function codeOwner(products: readonly Product[], code: string, exceptId?: string): Product | null {
  return products.find((p) => p.id !== exceptId && hasCode(p, code)) ?? null;
}

/** Primer choque de una lista de códigos con los de otros productos. */
export function codeClash(products: readonly Product[], codes: readonly string[], exceptId?: string): { code: string; owner: Product } | null {
  for (const code of codes) {
    const owner = codeOwner(products, code, exceptId);
    if (owner) return { code, owner };
  }
  return null;
}

/**
 * Busca un producto activo por cualquiera de sus códigos. Si el código principal de uno coincide,
 * gana ese (no debería pasar que dos lo tengan, pero los datos viejos podrían traerlo).
 */
export function findByCode(products: readonly Product[], code: string): Product | null {
  const active = products.filter((p) => p.active);
  return active.find((p) => p.barcode === code) ?? active.find((p) => p.altBarcodes?.includes(code)) ?? null;
}

/**
 * Lector USB en el campo «Código de barras» de un formulario (bloque 191): el lector escribe el código y manda Enter.
 * Ese Enter no debe guardar el formulario a medio llenar: se revisa el código, suena el pitido (`ok`) y se pasa al
 * siguiente campo. Avisa si el código ya es de otro producto (para editarlo en vez de duplicarlo) o si un EAN/UPC tiene
 * el dígito de control mal (suele ser una lectura o un tipeo errado).
 */
export function barcodeFieldEnter(raw: string, products: readonly Product[], editingId?: string):
  { ok: boolean; code: string; owner?: Product; message?: string } {
  const code = normalizeBarcode(raw);
  if (!code) return { ok: false, code, message: 'No llegó ningún código. Vuelve a escanearlo.' };
  if (/^\d{8}$|^\d{12,14}$/.test(code) && !isValidGS1(code)) {
    return { ok: false, code, message: `El código ${code} tiene el dígito de control mal: vuelve a escanearlo o revisa lo tipeado.` };
  }
  const owner = codeOwner(products, code, editingId || undefined);
  if (owner) return { ok: false, code, owner, message: `Ese código ya es de «${owner.name}».` };
  return { ok: true, code };
}
