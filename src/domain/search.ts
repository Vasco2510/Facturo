import type { Product } from './types';

/** Texto sin tildes ni mayúsculas para comparar: "Azúcar" → "azucar". La ñ se conserva. */
export function foldText(s: string): string {
  return s
    .replace(/ñ/g, '\u0000').replace(/Ñ/g, '\u0000')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\u0000/g, 'ñ')
    .toLowerCase().trim();
}

/**
 * Busca productos activos por nombre, categoría o código. Todas las palabras deben aparecer
 * (en cualquier orden). Primero los que empiezan con la búsqueda, luego por nombre.
 */
export function searchProducts(products: Product[], query: string, limit = 8): Product[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const q = words.join(' ');
  const scored: { p: Product; score: number; name: string }[] = [];
  for (const p of products) {
    if (!p.active) continue;
    const name = foldText(p.name);
    const hay = `${name} ${foldText(p.category ?? '')} ${foldText(p.brand ?? '')} ${foldText(p.content ?? '')} ${foldText((p.aliases ?? []).join(' '))} ${p.barcode} ${(p.altBarcodes ?? []).join(' ')}`;
    if (!words.every((w) => hay.includes(w))) continue;
    const score = name.startsWith(q) ? 0 : name.split(/\s+/).some((t) => t.startsWith(words[0])) ? 1 : 2;
    scored.push({ p, score, name });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name, 'es'))
    .slice(0, limit)
    .map((x) => x.p);
}
