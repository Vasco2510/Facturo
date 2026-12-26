/**
 * Bloque 259: el campo de la Caja recibe a la vez lo que escribe el lector (un código y Enter) y lo que escribe el
 * vendedor (nombre, categoría o presentación: «leche 1 litro», «arroz», «galletas 500 g»). Aquí se decide qué es cada
 * cosa. Lógica pura; la pantalla está en `components/CashSearch.tsx`.
 */
import { normalizeBarcode } from './barcode';

export type CashInput =
  | { kind: 'codigo'; code: string; qty?: number }
  | { kind: 'texto'; query: string; qty?: number };

/** Lo que manda un lector: solo dígitos (EAN, UPC, internos 200…) o un enlace GS1 Digital Link / QR sin espacios. */
export function looksLikeCode(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/^\d[\d\s]*$/.test(t)) return true;
  return /^https?:\/\/\S+$/i.test(t);
}

/**
 * «3*7750…» o «3x7750…» = 3 unidades de ese código; «2*arroz» = buscar arroz y sumar 2. Sin letras → código; con letras
 * → búsqueda. Vacío → null.
 */
export function parseCashInput(raw: string): CashInput | null {
  const text = raw.trim();
  if (!text) return null;
  const m = /^(\d{1,3})\s*[*xX]\s*(.+)$/.exec(text);
  const qty = m ? Number(m[1]) : undefined;
  const rest = (m ? m[2] : text).trim();
  if (!rest) return null;
  const withQty = qty && qty > 0 ? { qty } : {};
  if (looksLikeCode(rest)) {
    const code = normalizeBarcode(rest);
    return code ? { kind: 'codigo', code, ...withQty } : null;
  }
  return { kind: 'texto', query: rest, ...withQty };
}

/** Se muestra la lista de resultados solo cuando se está escribiendo un nombre (el lector no la hace parpadear). */
export function showsResults(raw: string): boolean {
  return parseCashInput(raw)?.kind === 'texto';
}
