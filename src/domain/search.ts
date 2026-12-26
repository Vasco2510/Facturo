import type { Product } from './types';

/** Texto sin tildes ni mayúsculas para comparar: "Azúcar" → "azucar". La ñ se conserva. */
export function foldText(s: string): string {
  return s
    .replace(/ñ/g, '\u0000').replace(/Ñ/g, '\u0000')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\u0000/g, 'ñ')
    .toLowerCase().trim();
}

const SIZE_UNITS: [RegExp, string][] = [
  [/(\d+(?:[.,]\d+)?)\s*(?:mililitros?|ml|cc)\b/g, 'ml'],
  [/(\d+(?:[.,]\d+)?)\s*(?:litros?|lts?|l)\b/g, 'l'],
  [/(\d+(?:[.,]\d+)?)\s*(?:kilogramos?|kilos?|kgs?)\b/g, 'kg'],
  [/(\d+(?:[.,]\d+)?)\s*(?:gramos?|grs?|g)\b/g, 'g'],
];

/**
 * Bloque 259: la presentación se escribe de muchas formas («1 litro», «1Lt», «1 L»; «500 gramos», «500gr»): todas
 * quedan en una sola («1l», «500g», «400ml», «1kg»), en el texto del producto y en lo que se busca. Recibe texto ya
 * pasado por `foldText`.
 */
export function foldSizes(folded: string): string {
  let out = folded;
  for (const [re, unit] of SIZE_UNITS) out = out.replace(re, (_m, n: string) => `${n.replace(',', '.')}${unit}`);
  return out;
}

/** Una palabra de unidad sola («litro», «gramos») busca cualquier tamaño en esa unidad. */
const LONE_UNIT: Record<string, RegExp> = {
  litro: /\d(?:\.\d+)?l\b/, litros: /\d(?:\.\d+)?l\b/, lt: /\d(?:\.\d+)?l\b/, lts: /\d(?:\.\d+)?l\b/,
  ml: /\d(?:\.\d+)?ml\b/, mililitros: /\d(?:\.\d+)?ml\b/,
  gramo: /\d(?:\.\d+)?g\b/, gramos: /\d(?:\.\d+)?g\b/, gr: /\d(?:\.\d+)?g\b/, grs: /\d(?:\.\d+)?g\b/,
  kilo: /\d(?:\.\d+)?kg\b/, kilos: /\d(?:\.\d+)?kg\b/, kg: /\d(?:\.\d+)?kg\b/,
};

/**
 * Busca productos activos por nombre, categoría o código. Todas las palabras deben aparecer
 * (en cualquier orden). Primero los que empiezan con la búsqueda, luego por nombre.
 */
export function searchProducts(products: Product[], query: string, limit = 8): Product[] {
  const words = foldSizes(foldText(query)).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const q = words.join(' ');
  const has = (hay: string, w: string) => hay.includes(w) || (LONE_UNIT[w]?.test(hay) ?? false);
  const scored: { p: Product; score: number; name: string }[] = [];
  for (const p of products) {
    if (!p.active) continue;
    const name = foldText(p.name);
    const hay = foldSizes(`${name} ${foldText(p.category ?? '')} ${foldText(p.brand ?? '')} ${foldText(p.content ?? '')} ${foldText((p.aliases ?? []).join(' '))} ${p.barcode} ${(p.altBarcodes ?? []).join(' ')}`);
    if (!words.every((w) => has(hay, w))) continue;
    const score = name.startsWith(q) ? 0 : name.split(/\s+/).some((t) => t.startsWith(words[0])) ? 1 : 2;
    scored.push({ p, score, name });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name, 'es'))
    .slice(0, limit)
    .map((x) => x.p);
}
