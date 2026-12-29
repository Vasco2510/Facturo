/**
 * «Completar ficha» desde el cuadro de precios de mercado (bloque 236). Con lo que se encontró de un código que no está
 * registrado (la sugerencia del catálogo / Open Food Facts y los precios de las tiendas) se llena el alta rápida:
 * nombre, presentación («botella 500 ml») y precio de venta = el promedio de los precios encontrados.
 *
 * La ficha del alta rápida no está completa (no se guarda) hasta tener nombre, precio de venta y presentación.
 */
import { contentOf } from './marketPrices';
import { liveRange, type LivePrice } from './livePrices';
import type { Cents } from './types';

export interface FichaPrefill {
  name: string;
  brand?: string;
  /** Presentación: «botella 500 ml», «sachet 50 ml», «bolsa 1 kg». */
  content?: string;
  /** Precio de venta propuesto: el promedio de lo encontrado. */
  priceCents?: Cents;
  /** Cuántos precios se promediaron (para decirlo en pantalla). */
  pricesUsed: number;
}

const PACKS = ['botella', 'lata', 'sachet', 'doypack', 'bolsa', 'caja', 'paquete', 'frasco', 'tarro', 'pote', 'tableta', 'barra', 'sobre', 'galonera', 'tetrapak', 'six pack', 'display'];

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** «500 ml», «1 kg», «6 und» a partir de la cantidad leída (1000 g → 1 kg, 1000 ml → 1 L). */
function amountText(c: { amount: number; unit: 'ml' | 'g' | 'und' }): string {
  if (c.unit === 'g' && c.amount >= 1000 && c.amount % 100 === 0) return `${c.amount / 1000} kg`;
  if (c.unit === 'ml' && c.amount >= 1000 && c.amount % 100 === 0) return `${c.amount / 1000} L`;
  return `${c.amount} ${c.unit}`;
}

/**
 * La presentación a partir de uno o más textos (la sugerencia y los nombres de las tiendas): el envase si alguno lo
 * dice y la cantidad. «Gaseosa INCA KOLA Botella 500ml» → «botella 500 ml». Sin cantidad, nada.
 */
export function presentationFrom(...texts: (string | undefined)[]): string | undefined {
  const all = texts.filter((t): t is string => Boolean(t?.trim()));
  const amount = all.map(contentOf).find((c) => c !== null);
  if (!amount) return undefined;
  const pack = PACKS.find((p) => all.some((t) => new RegExp(`\\b${p}\\b`).test(fold(t))));
  return `${pack ? `${pack} ` : ''}${amountText(amount)}`;
}

/** Quita del nombre la cantidad («Chocolate Sublime 30 g» → «Chocolate Sublime»): va en su propio campo. */
export function nameWithoutAmount(name: string): string {
  return name.replace(/\s*\b\d+(?:[.,]\d+)?\s*(ml|cc|l|lt|lts|litros?|g|gr|grs|kg|kilos?|und|unid|unidades)\b\.?/gi, '').replace(/\s+/g, ' ').trim();
}

/** Lo que se llena con «Completar ficha». */
export function prefillFromLive(input: { title: string; info?: { name: string; brand?: string; content?: string }; results: readonly LivePrice[] }): FichaPrefill {
  const base = input.info?.name?.trim() || input.title.trim();
  const content = presentationFrom(input.info?.content, input.info?.name, input.title, ...input.results.map((r) => r.name));
  // El envase ya va en la presentación: «Chocograjeas La Ibérica Caja 100g» → «Chocograjeas La Ibérica».
  const pack = content && PACKS.find((p) => content.startsWith(`${p} `));
  const bare = nameWithoutAmount(base).replace(pack ? new RegExp(`\\s*\\b${pack}\\b`, 'i') : /$^/, '').replace(/\s+/g, ' ').trim();
  const name = bare || nameWithoutAmount(base) || base;
  const range = liveRange(input.results);
  return {
    name: name.slice(0, 80),
    ...(input.info?.brand ? { brand: input.info.brand } : {}),
    ...(content ? { content } : {}),
    ...(range ? { priceCents: range.avg } : {}),
    pricesUsed: input.results.length,
  };
}

export type FichaField = 'nombre' | 'precio de venta' | 'presentación';

/** Lo que falta para que la ficha esté completa (vacío = se puede guardar). */
export function fichaMissing(f: { name: string; priceCents: Cents | null; content: string }): FichaField[] {
  const out: FichaField[] = [];
  if (!f.name.trim()) out.push('nombre');
  if (f.priceCents == null || f.priceCents <= 0) out.push('precio de venta');
  if (!f.content.trim()) out.push('presentación');
  return out;
}

/** «Falta: precio de venta y presentación». */
export function missingText(fields: readonly FichaField[]): string {
  if (!fields.length) return '';
  const list = fields.length === 1 ? fields[0] : `${fields.slice(0, -1).join(', ')} y ${fields[fields.length - 1]}`;
  return `Falta: ${list}.`;
}
