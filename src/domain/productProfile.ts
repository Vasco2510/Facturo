/**
 * Ficha de producto más completa (bloque 154). Campos nuevos, todos opcionales: marca, contenido («500 ml»), nota,
 * unidades por caja del proveedor, afectación del IGV, perecible y vida útil, ubicación, stock máximo, alias de
 * búsqueda y unidad SUNAT. Aquí está la limpieza y validación (la usan `resolveProductSave` en los dos backends y la
 * importación) y el paso de texto a valores (formulario, Registrar y columnas CSV/Excel: mismas reglas).
 *
 * Lo que vale lo de siempre no se guarda: IGV «gravado», «no perecible», unidad SUNAT por defecto (NIU / KGM) quedan
 * sin valor, así los productos de antes se leen igual y las filas de la nube no cambian.
 */
import { foldText } from './search';
import type { Product, Unit } from './types';

export type IgvKind = 'gravado' | 'exonerado' | 'inafecto';

export const IGV_KINDS: readonly IgvKind[] = ['gravado', 'exonerado', 'inafecto'];

export const IGV_LABEL: Record<IgvKind, string> = {
  gravado: 'Gravado (18 %)',
  exonerado: 'Exonerado (p. ej. verduras y frutas frescas)',
  inafecto: 'Inafecto',
};

/** Unidades de medida SUNAT (catálogo 03) que más usa una tienda. Cualquier código de 2 o 3 letras vale. */
export const SUNAT_UNITS: readonly { code: string; label: string }[] = [
  { code: 'NIU', label: 'Unidad' },
  { code: 'KGM', label: 'Kilogramo' },
  { code: 'GRM', label: 'Gramo' },
  { code: 'LTR', label: 'Litro' },
  { code: 'MLT', label: 'Mililitro' },
  { code: 'MTR', label: 'Metro' },
  { code: 'BX', label: 'Caja' },
  { code: 'DZN', label: 'Docena' },
  { code: 'PK', label: 'Paquete' },
  { code: 'BG', label: 'Bolsa' },
  { code: 'BO', label: 'Botella' },
];

/** Unidad SUNAT por defecto de cada unidad de venta. */
export const defaultSunatUnit = (unit: Unit): string => (unit === 'kg' ? 'KGM' : 'NIU');

export interface ProductProfile {
  brand?: string;
  /** Lo que trae el envase, como se lee: «500 ml», «1 kg», «x 6». */
  content?: string;
  /** Nota libre de la ficha («lo trae el de los lunes»). */
  note?: string;
  /** Unidades por caja del proveedor (caja x 12), para pedir y recibir por caja. */
  caseUnits?: number;
  /** Sin valor = gravado. */
  igv?: IgvKind;
  perishable?: boolean;
  /** Vida útil típica en días (implica perecible). */
  shelfLifeDays?: number;
  /** Pasillo / estante. */
  location?: string;
  /** Stock máximo (tope para no sobrecomprar); sin valor = sin tope. */
  maxStock?: number;
  /** Otros nombres con que se busca el producto («gaseosa» → «cola»). */
  aliases?: string[];
  /** Unidad SUNAT; sin valor = la de la unidad de venta. */
  sunatUnit?: string;
}

export const PROFILE_KEYS = ['brand', 'content', 'note', 'caseUnits', 'igv', 'perishable', 'shelfLifeDays', 'location', 'maxStock', 'aliases', 'sunatUnit'] as const;
export type ProfileKey = (typeof PROFILE_KEYS)[number];

export const PROFILE_LIMITS = {
  brand: 40,
  content: 30,
  note: 200,
  location: 30,
  alias: 30,
  aliases: 10,
  caseUnitsMin: 2,
  caseUnitsMax: 9999,
  shelfLifeMax: 3650,
  maxStockMax: 1_000_000,
} as const;

export const PROFILE_LABEL: Record<ProfileKey, string> = {
  brand: 'Marca',
  content: 'Contenido',
  note: 'Nota',
  caseUnits: 'Unidades por caja',
  igv: 'IGV',
  perishable: 'Perecible',
  shelfLifeDays: 'Vida útil (días)',
  location: 'Ubicación',
  maxStock: 'Stock máximo',
  aliases: 'Alias',
  sunatUnit: 'Unidad SUNAT',
};

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

export type ProfileInput = { [K in ProfileKey]?: ProductProfile[K] | null };

function text(v: unknown, label: string, max: number): { value?: string } | { error: string } {
  if (v == null) return {};
  if (typeof v !== 'string') return { error: `${label} inválido` };
  const t = squash(v);
  if (!t) return {};
  if (t.length > max) return { error: `${label} puede tener hasta ${max} caracteres` };
  return { value: t };
}

/**
 * Limpia y valida la ficha. `minStock` y `unit` son los del producto (el máximo no puede ser menor que el mínimo y
 * un producto por unidad lleva el máximo entero). Devuelve solo los campos con valor.
 */
export function cleanProfile(input: ProfileInput, ctx: { unit: Unit; minStock?: number }): { profile: ProductProfile } | { error: string } {
  const out: ProductProfile = {};
  for (const [key, label, max] of [['brand', 'La marca', PROFILE_LIMITS.brand], ['content', 'El contenido', PROFILE_LIMITS.content], ['note', 'La nota', PROFILE_LIMITS.note], ['location', 'La ubicación', PROFILE_LIMITS.location]] as const) {
    const r = text(input[key], label, max);
    if ('error' in r) return r;
    if (r.value) out[key] = r.value;
  }
  const c = input.caseUnits;
  if (c != null) {
    if (!Number.isInteger(c) || c < PROFILE_LIMITS.caseUnitsMin || c > PROFILE_LIMITS.caseUnitsMax) {
      return { error: `Las unidades por caja deben ser un entero de ${PROFILE_LIMITS.caseUnitsMin} a ${PROFILE_LIMITS.caseUnitsMax}` };
    }
    out.caseUnits = c;
  }
  if (input.igv != null) {
    if (!IGV_KINDS.includes(input.igv)) return { error: 'La afectación del IGV debe ser gravado, exonerado o inafecto' };
    if (input.igv !== 'gravado') out.igv = input.igv;
  }
  if (input.perishable != null && typeof input.perishable !== 'boolean') return { error: 'Perecible inválido' };
  const days = input.shelfLifeDays;
  if (days != null) {
    if (!Number.isInteger(days) || days < 1 || days > PROFILE_LIMITS.shelfLifeMax) {
      return { error: `La vida útil debe ser un entero de 1 a ${PROFILE_LIMITS.shelfLifeMax} días` };
    }
    out.shelfLifeDays = days;
  }
  if (input.perishable === true || out.shelfLifeDays != null) out.perishable = true;
  const max = input.maxStock;
  if (max != null) {
    if (!Number.isFinite(max) || max < 0 || max > PROFILE_LIMITS.maxStockMax) return { error: 'El stock máximo debe ser un número desde 0' };
    if (ctx.unit === 'und' && !Number.isInteger(max)) return { error: 'El stock máximo de un producto por unidad va en números enteros' };
    if (max > 0) {
      if ((ctx.minStock ?? 0) > max) return { error: `El stock máximo (${max}) no puede ser menor que el mínimo (${ctx.minStock})` };
      out.maxStock = max;
    }
  }
  if (input.aliases != null) {
    if (!Array.isArray(input.aliases)) return { error: 'Alias inválidos' };
    const seen = new Set<string>();
    const list: string[] = [];
    for (const raw of input.aliases) {
      const a = squash(String(raw ?? ''));
      if (!a || seen.has(foldText(a))) continue;
      if (a.length > PROFILE_LIMITS.alias) return { error: `Cada alias puede tener hasta ${PROFILE_LIMITS.alias} caracteres` };
      seen.add(foldText(a));
      list.push(a);
    }
    if (list.length > PROFILE_LIMITS.aliases) return { error: `Como máximo ${PROFILE_LIMITS.aliases} alias por producto` };
    if (list.length) out.aliases = list;
  }
  if (input.sunatUnit != null) {
    const u = String(input.sunatUnit).trim().toUpperCase();
    if (u) {
      if (!/^[A-Z0-9]{2,3}$/.test(u)) return { error: 'La unidad SUNAT es un código de 2 o 3 letras (NIU, KGM…)' };
      if (u !== defaultSunatUnit(ctx.unit)) out.sunatUnit = u;
    }
  }
  return { profile: out };
}

/** Quita de un objeto todos los campos de la ficha y pone los ya limpios. */
export function withProfile<T extends object>(obj: T, profile: ProductProfile): T {
  const out = { ...obj } as Record<string, unknown>;
  for (const k of PROFILE_KEYS) delete out[k];
  return { ...out, ...profile } as T;
}

/** Los campos de la ficha que tiene un producto (o cualquier objeto con ellos). */
export function profileOf(p: Partial<Pick<Product, ProfileKey>>): ProductProfile {
  const out: ProductProfile = {};
  for (const k of PROFILE_KEYS) {
    const v = p[k];
    if (v !== undefined && !(Array.isArray(v) && !v.length)) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

export const sunatUnitOf = (p: Pick<Product, 'unit' | 'sunatUnit'>): string => p.sunatUnit ?? defaultSunatUnit(p.unit);
export const igvOf = (p: Pick<Product, 'igv'>): IgvKind => p.igv ?? 'gravado';

/** «Inca Kola 500 ml» para mostrar junto al nombre, sin repetir lo que el nombre ya dice. */
export function productLabel(p: Pick<Product, 'name' | 'brand' | 'content'>): string {
  const parts = [p.name.trim()];
  const folded = foldText(p.name);
  if (p.brand && !folded.includes(foldText(p.brand))) parts.push(p.brand);
  if (p.content && !folded.includes(foldText(p.content))) parts.push(p.content);
  return parts.join(' ');
}

// ───────────── Cajas ─────────────

/** Cajas que hacen falta para `units` unidades (hacia arriba) y las que sobran. Sin tamaño de caja: null. */
export function casesFor(units: number, caseUnits: number | undefined): { cases: number; units: number; extra: number } | null {
  if (!caseUnits || caseUnits < 2 || !(units > 0)) return null;
  const cases = Math.ceil(units / caseUnits);
  return { cases, units: cases * caseUnits, extra: cases * caseUnits - units };
}

/** «2 cajas (24 und)», para el pedido al proveedor. */
export function casesText(units: number, caseUnits: number | undefined): string {
  const c = casesFor(units, caseUnits);
  if (!c) return `${units} und`;
  return `${c.cases} caja${c.cases === 1 ? '' : 's'} x ${caseUnits} (${c.units} und)`;
}

/** Cuánto se puede pedir sin pasar del stock máximo (nunca negativo); sin máximo, null. */
export function roomToMax(p: Pick<Product, 'stock' | 'maxStock'>): number | null {
  if (!p.maxStock) return null;
  return Math.max(0, Math.round((p.maxStock - p.stock) * 1000) / 1000);
}

// ───────────── Del texto a los valores (formulario, Registrar, CSV/Excel) ─────────────

/** Cada campo como texto. Un campo vacío es «sin valor». */
export type ProfileText = { [K in ProfileKey]: string };

export const EMPTY_PROFILE_TEXT: ProfileText = {
  brand: '', content: '', note: '', caseUnits: '', igv: '', perishable: '', shelfLifeDays: '', location: '', maxStock: '', aliases: '', sunatUnit: '',
};

/** Separador de alias en una celda del CSV/Excel y en el formulario. */
export const ALIAS_SEPARATOR = '|';

const YES = new Set(['si', 'sí', 's', 'yes', 'y', '1', 'true', 'x']);
const NO = new Set(['no', 'n', '0', 'false']);

function intOf(t: string): number {
  return /^\d+$/.test(t) ? Number(t) : NaN;
}

/**
 * Lee los campos escritos como texto. Solo trae los campos que tienen texto (con `all`, todos: lo vacío queda
 * `undefined`, así el formulario puede borrar un dato al editar). Los errores son de formato; las demás reglas las
 * revisa `cleanProfile`.
 */
export function parseProfileText(t: Partial<ProfileText>, opts: { all?: boolean } = {}): { profile: ProductProfile; errors: string[] } {
  const errors: string[] = [];
  const profile: ProductProfile = {};
  const get = (k: ProfileKey) => (t[k] ?? '').trim();
  const put = <K extends ProfileKey>(k: K, v: ProductProfile[K] | undefined) => {
    if (v !== undefined || opts.all) (profile as Record<string, unknown>)[k] = v;
  };
  for (const k of ['brand', 'content', 'note', 'location'] as const) put(k, get(k) ? squash(get(k)) : undefined);
  const caseUnits = get('caseUnits');
  if (caseUnits) {
    const n = intOf(caseUnits);
    if (Number.isNaN(n)) errors.push('unidades por caja inválidas (número entero)');
    else put('caseUnits', n);
  } else put('caseUnits', undefined);
  const igv = foldText(get('igv'));
  if (igv) {
    const kind = IGV_KINDS.find((k) => k === igv || (igv === 'exonerada' && k === 'exonerado') || (igv === 'inafecta' && k === 'inafecto') || (igv === 'gravada' && k === 'gravado'));
    if (!kind) errors.push('IGV debe ser gravado, exonerado o inafecto');
    else put('igv', kind);
  } else put('igv', undefined);
  const per = foldText(get('perishable'));
  if (per) {
    if (YES.has(per)) put('perishable', true);
    else if (NO.has(per)) put('perishable', false);
    else errors.push('perecible debe ser si o no');
  } else put('perishable', undefined);
  const days = get('shelfLifeDays');
  if (days) {
    const n = intOf(days);
    if (Number.isNaN(n)) errors.push('vida útil inválida (días, número entero)');
    else put('shelfLifeDays', n);
  } else put('shelfLifeDays', undefined);
  const max = get('maxStock').replace(',', '.');
  if (max) {
    if (!/^\d+(\.\d{1,3})?$/.test(max)) errors.push('stock máximo inválido (número desde 0)');
    else put('maxStock', Number(max));
  } else put('maxStock', undefined);
  const aliases = get('aliases');
  put('aliases', aliases ? aliases.split(/[|;]+/).map(squash).filter(Boolean) : undefined);
  const unit = get('sunatUnit');
  put('sunatUnit', unit ? unit.toUpperCase() : undefined);
  return { profile, errors };
}

/** Los valores de una ficha como texto (para el formulario y la exportación). */
export function profileToText(p: Partial<Pick<Product, ProfileKey>>): ProfileText {
  return {
    brand: p.brand ?? '',
    content: p.content ?? '',
    note: p.note ?? '',
    caseUnits: p.caseUnits ? String(p.caseUnits) : '',
    igv: p.igv ?? '',
    perishable: p.perishable ? 'si' : '',
    shelfLifeDays: p.shelfLifeDays ? String(p.shelfLifeDays) : '',
    location: p.location ?? '',
    maxStock: p.maxStock ? String(p.maxStock) : '',
    aliases: (p.aliases ?? []).join(ALIAS_SEPARATOR),
    sunatUnit: p.sunatUnit ?? '',
  };
}

/** Un valor de la ficha para mostrar («—» si no tiene). */
export function profileValueText(key: ProfileKey, p: Partial<Pick<Product, ProfileKey>>): string {
  const t = profileToText(p);
  if (key === 'igv') return IGV_LABEL[p.igv ?? 'gravado'].split(' (')[0].toLowerCase();
  if (key === 'perishable') return p.perishable ? 'sí' : 'no';
  if (key === 'aliases') return (p.aliases ?? []).join(', ') || '—';
  return t[key] || '—';
}

/** ¿Son iguales los dos valores de un campo? (la lista de alias se compara en orden). */
export function sameProfileValue(key: ProfileKey, a: ProductProfile, b: ProductProfile): boolean {
  return JSON.stringify(a[key] ?? null) === JSON.stringify(b[key] ?? null);
}

/** Textos para la bitácora: los cambios de la ficha entre dos versiones del producto. */
export function profileChangeParts(prev: Product, next: Product): string[] {
  const parts: string[] = [];
  for (const k of PROFILE_KEYS) {
    if (!sameProfileValue(k, prev, next)) parts.push(`${PROFILE_LABEL[k].toLowerCase()}: ${profileValueText(k, next)}`);
  }
  return parts;
}

/** Nombre completo de un producto que puede no existir (borrado): su `productLabel` o, si falta, `fallback`. */
export const labelOrId = (p: Pick<Product, 'name' | 'brand' | 'content'> | undefined, fallback: string): string => (p ? productLabel(p) : fallback);
