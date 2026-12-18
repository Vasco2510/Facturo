import type { ImportRow } from './csvImport';
import { formatPEN } from './money';
import { cleanProfile, PROFILE_KEYS, PROFILE_LABEL, profileOf, profileValueText, sameProfileValue, type ProductProfile, type ProfileKey } from './productProfile';
import { wholesaleConflict } from './scheduledPrices';
import { roundQty } from './scale';
import type { Cents, Product } from './types';

/**
 * Importar que crea y actualiza (bloque 114). Función pura: recibe las filas ya leídas (de CSV hoy, de Excel
 * en el bloque 115) y los productos de ahora, y dice qué pasa con cada fila. La misma función la usan la
 * vista previa y el repositorio al aplicar (que la vuelve a correr con los datos del momento).
 */

/** Qué significa la columna stock de un producto que ya existe. */
export type ImportStockMode = 'conteo' | 'llegada';

export const IMPORT_STOCK_MODE_LABEL: Record<ImportStockMode, string> = {
  conteo: 'Es lo que hay (ajuste)',
  llegada: 'Llegó (ingreso)',
};

export const IMPORT_STOCK_MODE_HELP: Record<ImportStockMode, string> = {
  conteo: 'El número es el stock contado: se ajusta la diferencia con un movimiento de ajuste.',
  llegada: 'El número es lo que llegó: se suma con un movimiento de ingreso.',
};

/** Lo que el usuario puede tocar al importar (además de «importar en lote», que abre la pantalla). */
export interface ImportAccess {
  /** Cambiar precios de productos que ya existen. */
  prices: boolean;
  /** Ajustar stock (modo «es lo que hay»). */
  stock: boolean;
  /** Registrar ingresos (modo «llegó»). */
  receive: boolean;
}

export type ImportStatus = 'nuevo' | 'cambia' | 'igual' | 'error';

export const IMPORT_STATUS_LABEL: Record<ImportStatus, string> = {
  nuevo: 'Nuevo',
  cambia: 'Cambia',
  igual: 'Igual',
  error: 'Error',
};

export type ImportField = 'name' | 'price' | 'category' | 'cost' | 'min' | 'stock' | ProfileKey;

export const IMPORT_FIELD_LABEL: Record<ImportField, string> = {
  name: 'Nombre',
  price: 'Precio',
  category: 'Categoría',
  cost: 'Costo',
  min: 'Mínimo',
  stock: 'Stock',
  ...PROFILE_LABEL,
};

/** Un campo que cambia: antes → después, ya en texto para mostrar. */
export interface ImportChange {
  field: ImportField;
  before: string;
  after: string;
}

/** Datos para crear un producto nuevo. */
export interface ImportCreate extends ProductProfile {
  barcode: string;
  name: string;
  priceCents: Cents;
  stock: number;
  category?: string;
  costCents?: Cents;
  minStock?: number;
}

/** Cambios de un producto que ya existe (solo lo que cambia). */
export interface ImportUpdate extends ProductProfile {
  productId: string;
  name?: string;
  priceCents?: Cents;
  category?: string;
  costCents?: Cents;
  minStock?: number;
  /** Movimiento de stock: ajuste por la diferencia (conteo) o ingreso (llegó). */
  movement?: { type: 'adjustment' | 'purchase'; quantity: number };
}

export interface ImportLine {
  line: number;
  barcode: string;
  /** Nombre para mostrar (el del archivo o el del producto). */
  name: string;
  status: ImportStatus;
  changes: ImportChange[];
  errors: string[];
  create?: ImportCreate;
  update?: ImportUpdate;
}

export interface ImportPlan {
  lines: ImportLine[];
  counts: Record<ImportStatus, number>;
  /** Hay algo que guardar y ninguna fila con error (todo o nada). */
  canApply: boolean;
}

const qty = (n: number) => String(roundQty(n));
const money = (c: Cents | undefined) => (c == null ? '—' : formatPEN(c));

/** Busca por código principal y luego por códigos extra, también entre los desactivados. */
function findAnyByCode(products: readonly Product[], code: string): Product | undefined {
  return products.find((p) => p.barcode === code) ?? products.find((p) => p.altBarcodes?.includes(code));
}

function planNew(row: ImportRow, errors: string[]): ImportLine {
  const line: ImportLine = { line: row.line, barcode: row.barcode, name: row.name ?? '', status: 'nuevo', changes: [], errors };
  if (!row.name) errors.push('falta el nombre (producto nuevo)');
  if (row.priceCents == null) errors.push('falta el precio (producto nuevo)');
  const stock = row.stock ?? 0;
  if (!Number.isInteger(stock)) errors.push('stock inicial entero (el producto nuevo se vende por unidad)');
  let profile: ProductProfile = {};
  if (row.profile) {
    const c = cleanProfile(row.profile, { unit: 'und', minStock: row.minStock });
    if ('error' in c) errors.push(c.error);
    else profile = c.profile;
  }
  if (errors.length) return { ...line, status: 'error' };
  line.create = {
    barcode: row.barcode,
    name: row.name!,
    priceCents: row.priceCents!,
    stock,
    ...(row.category ? { category: row.category } : {}),
    ...(row.costCents != null ? { costCents: row.costCents } : {}),
    ...(row.minStock != null ? { minStock: row.minStock } : {}),
    ...profile,
  };
  return line;
}

function planExisting(row: ImportRow, p: Product, mode: ImportStockMode, access: ImportAccess, errors: string[]): ImportLine {
  const line: ImportLine = { line: row.line, barcode: row.barcode, name: row.name ?? p.name, status: 'igual', changes: [], errors };
  const update: ImportUpdate = { productId: p.id };
  if (!p.active) errors.push(`«${p.name}» está desactivado: actívalo en Productos antes de importarlo`);

  if (row.name != null && row.name !== p.name) {
    update.name = row.name;
    line.changes.push({ field: 'name', before: p.name, after: row.name });
  }
  if (row.priceCents != null && row.priceCents !== p.priceCents) {
    if (!access.prices) errors.push('no tienes permiso para cambiar precios');
    const conflict = wholesaleConflict(p, row.priceCents);
    if (conflict) errors.push(conflict);
    update.priceCents = row.priceCents;
    line.changes.push({ field: 'price', before: formatPEN(p.priceCents), after: formatPEN(row.priceCents) });
  }
  if (row.category != null && row.category !== (p.category ?? '')) {
    update.category = row.category;
    line.changes.push({ field: 'category', before: p.category ?? '—', after: row.category });
  }
  if (row.costCents != null && row.costCents !== p.costCents) {
    update.costCents = row.costCents;
    line.changes.push({ field: 'cost', before: money(p.costCents), after: money(row.costCents) });
  }
  if (row.minStock != null && row.minStock !== p.minStock) {
    update.minStock = row.minStock;
    line.changes.push({ field: 'min', before: String(p.minStock), after: String(row.minStock) });
  }
  if (row.profile) {
    const now = profileOf(p);
    const c = cleanProfile({ ...now, ...row.profile }, { unit: p.unit, minStock: update.minStock ?? p.minStock });
    if ('error' in c) errors.push(c.error);
    else {
      for (const k of PROFILE_KEYS) {
        if (sameProfileValue(k, now, c.profile)) continue;
        (update as unknown as Record<string, unknown>)[k] = c.profile[k];
        line.changes.push({ field: k, before: profileValueText(k, p), after: profileValueText(k, c.profile) });
      }
    }
  }
  if (row.stock != null) {
    const quantity = mode === 'conteo' ? roundQty(row.stock - p.stock) : row.stock;
    if (quantity !== 0) {
      if (p.combo?.length) errors.push('un combo no tiene stock propio: ajusta sus partes');
      else if (p.unit === 'und' && !Number.isInteger(row.stock)) errors.push('stock entero (se vende por unidad)');
      if (mode === 'conteo' && !access.stock) errors.push('no tienes permiso para ajustar stock');
      if (mode === 'llegada' && !access.receive) errors.push('no tienes permiso para registrar ingresos');
      update.movement = { type: mode === 'conteo' ? 'adjustment' : 'purchase', quantity };
      line.changes.push({ field: 'stock', before: qty(p.stock), after: qty(p.stock + quantity) });
    }
  }
  if (errors.length) return { ...line, status: 'error' };
  if (!line.changes.length) return line;
  return { ...line, status: 'cambia', update };
}

/**
 * Dice qué pasa con cada fila contra los productos de ahora: nuevo (no existe el código), cambia (qué campo,
 * antes → después), igual (nada distinto) o error. Una celda vacía no cambia nada. El stock de un producto que
 * ya existe se toma como conteo («es lo que hay») o como lo que llegó, según `mode`. Solo se puede aplicar si
 * ninguna fila tiene error y algo cambia: todo o nada.
 */
export function planImport(rows: readonly ImportRow[], products: readonly Product[], mode: ImportStockMode, access: ImportAccess): ImportPlan {
  // Dos filas del archivo que apuntan al mismo producto (una por su código principal y otra por un código extra).
  const firstLineOf = new Map<string, number>();
  const lines = rows.map((row) => {
    const errors = [...row.errors];
    const p = row.barcode ? findAnyByCode(products, row.barcode) : undefined;
    if (!p) return planNew(row, errors);
    const prev = firstLineOf.get(p.id);
    if (prev == null) firstLineOf.set(p.id, row.line);
    else if (!errors.some((e) => e.startsWith('código repetido'))) errors.push(`es el mismo producto de la fila ${prev}`);
    return planExisting(row, p, mode, access, errors);
  });
  const counts: Record<ImportStatus, number> = { nuevo: 0, cambia: 0, igual: 0, error: 0 };
  for (const l of lines) counts[l.status]++;
  return { lines, counts, canApply: counts.error === 0 && counts.nuevo + counts.cambia > 0 };
}

/** Por qué no se puede aplicar (o null si se puede). */
export function importPlanProblem(plan: ImportPlan): string | null {
  if (plan.counts.error) return `Hay ${plan.counts.error} fila${plan.counts.error === 1 ? '' : 's'} con error: corrige el archivo y vuelve a cargarlo (se importa todo o nada)`;
  if (!plan.counts.nuevo && !plan.counts.cambia) return 'No hay nada que crear ni cambiar: todo está igual';
  return null;
}

/** Resumen para la bitácora y el aviso final. */
export function importSummaryText(plan: ImportPlan, mode: ImportStockMode): string {
  const n = plan.counts;
  const parts = [`${n.nuevo} nuevo${n.nuevo === 1 ? '' : 's'}`, `${n.cambia} actualizado${n.cambia === 1 ? '' : 's'}`];
  if (n.igual) parts.push(`${n.igual} igual${n.igual === 1 ? '' : 'es'}`);
  const moves = plan.lines.some((l) => l.update?.movement);
  return `Importó productos: ${parts.join(', ')}${moves ? ` · stock: ${IMPORT_STOCK_MODE_LABEL[mode].toLowerCase()}` : ''}`;
}

/** Nota del movimiento de stock que deja la importación. */
export function importMovementNote(mode: ImportStockMode): string {
  return mode === 'conteo' ? 'Importación: es lo que hay' : 'Importación: llegó';
}
