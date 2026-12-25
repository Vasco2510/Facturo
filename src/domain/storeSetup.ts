/**
 * Asistente «Cargar mi tienda» (bloque 158): cuánto falta para que el catálogo quede listo para vender, en cuatro pasos.
 *
 * 1. Elegir de la plantilla de bodega (bloque 155): crea productos inactivos, con código interno 200… y precio 0.
 * 2. Recorrer el estante escaneando (bloque 157): cada código real se asocia a su producto de la plantilla.
 * 3. Poner precios y costos: lista del distribuidor (Importar), facturas (Comprobantes) o precio sugerido (Productos).
 * 4. Revisar lo que falta y activar los que ya están listos.
 *
 * Reglas (todo puro, sin repositorio):
 * - **Falta código** solo para productos de la plantilla que se venden por unidad y siguen con su código interno
 *   (sin un código real ni como adicional). Lo que se vende por kg no lleva código de barras; un producto propio con
 *   código interno a propósito (pan, «Sin código») tampoco cuenta.
 * - **Falta precio:** precio 0 (activo o no).
 * - **Falta costo:** sin costo cargado (no frena la activación: es un aviso para ver el margen). Los combos no cuentan.
 * - **Para activar:** solo los productos que la plantilla dejó inactivos (su nota empieza por «De la plantilla») y ya
 *   tienen precio y, si lo necesitan, código. Un producto que la persona desactivó a propósito nunca se activa aquí.
 */
import { productLabel } from './productProfile';
import { isInternalCode, TEMPLATE_NOTE_PREFIX } from './productRegister';
import type { Product } from './types';

export type SetupIssue = 'sin_codigo' | 'sin_precio' | 'sin_costo';

export const ISSUE_TEXT: Record<SetupIssue, string> = {
  sin_codigo: 'Falta su código de barras (escanéalo en Registrar)',
  sin_precio: 'Falta su precio',
  sin_costo: 'Falta su costo (para ver el margen)',
};

export type SetupStepId = 'plantilla' | 'escanear' | 'precios' | 'activar';

export interface SetupStep {
  id: SetupStepId;
  title: string;
  /** Qué hacer en este paso. */
  help: string;
  /** Cuánto queda o cuánto se hizo, para mostrar. */
  status: string;
  done: boolean;
}

export interface StoreSetup {
  /** Productos que cuentan (todos menos los combos, activos o no). */
  total: number;
  /** Listos para vender: activos, con precio y, si lo necesitan, con código. */
  ready: number;
  /** 0–100, redondeado hacia abajo (100 solo si está todo listo). */
  pct: number;
  /** Productos que todavía vienen de la plantilla (inactivos o esperando algo). */
  fromTemplate: number;
  pending: Record<SetupIssue, Product[]>;
  /** De la plantilla, inactivos y ya completos: se pueden activar. */
  toActivate: Product[];
  steps: SetupStep[];
}

/** ¿Lo dejó la plantilla y no se tocó su nota todavía? */
export const fromTemplate = (p: Pick<Product, 'note'>): boolean => p.note?.startsWith(TEMPLATE_NOTE_PREFIX) ?? false;

/** ¿Le falta el código real? Solo a los de la plantilla por unidad que siguen con su código interno. */
export function needsRealCode(p: Pick<Product, 'note' | 'unit' | 'barcode' | 'altBarcodes'>): boolean {
  if (!fromTemplate(p) || p.unit === 'kg') return false;
  return isInternalCode(p.barcode) && !(p.altBarcodes ?? []).some((c) => !isInternalCode(c));
}

/** Lo que le falta a un producto, en orden de importancia. */
export function setupIssues(p: Product): SetupIssue[] {
  const out: SetupIssue[] = [];
  if (needsRealCode(p)) out.push('sin_codigo');
  if (!(p.priceCents > 0)) out.push('sin_precio');
  if (!p.combo?.length && !(p.costCents != null && p.costCents > 0)) out.push('sin_costo');
  return out;
}

const byLabel = (a: Product, b: Product) => productLabel(a).localeCompare(productLabel(b), 'es');

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function storeSetup(products: readonly Product[]): StoreSetup {
  const counted = products.filter((p) => !p.combo?.length);
  const pending: Record<SetupIssue, Product[]> = { sin_codigo: [], sin_precio: [], sin_costo: [] };
  const toActivate: Product[] = [];
  let ready = 0;
  for (const p of counted) {
    const issues = setupIssues(p);
    for (const i of issues) pending[i].push(p);
    const complete = !issues.includes('sin_codigo') && !issues.includes('sin_precio');
    if (p.active && complete) ready++;
    if (!p.active && complete && fromTemplate(p)) toActivate.push(p);
  }
  for (const list of Object.values(pending)) list.sort(byLabel);
  toActivate.sort(byLabel);
  const total = counted.length;
  const pct = total === 0 ? 0 : ready === total ? 100 : Math.floor((ready * 100) / total);
  const templateCount = counted.filter(fromTemplate).length;
  const steps: SetupStep[] = [
    {
      id: 'plantilla',
      title: 'Elegir de la plantilla',
      help: 'Marca lo que vende tu tienda de la plantilla de bodega: se crean inactivos, sin código ni precio.',
      status: total === 0 ? 'Todavía no tienes productos' : `${plural(total, 'producto', 'productos')} en tu catálogo`,
      done: total > 0,
    },
    {
      id: 'escanear',
      title: 'Escanear el estante',
      help: 'En Registrar, escanea cada producto: si es de la plantilla, «Es este: asociar el código».',
      status: pending.sin_codigo.length ? `Faltan ${plural(pending.sin_codigo.length, 'código', 'códigos')}` : 'Todos tienen su código',
      done: total > 0 && pending.sin_codigo.length === 0,
    },
    {
      id: 'precios',
      title: 'Poner precios y costos',
      help: 'Importa la lista de precios del distribuidor, aplica las facturas de compra o usa el precio sugerido desde el costo.',
      status: [
        pending.sin_precio.length ? `${plural(pending.sin_precio.length, 'producto', 'productos')} sin precio` : 'Todos tienen precio',
        pending.sin_costo.length ? `${pending.sin_costo.length} sin costo` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      done: total > 0 && pending.sin_precio.length === 0,
    },
    {
      id: 'activar',
      title: 'Revisar y activar',
      help: 'Los que ya tienen código y precio se activan para venderse en la Caja.',
      status: toActivate.length
        ? `${plural(toActivate.length, 'listo', 'listos')} para activar`
        : `${ready} de ${total} listos para vender`,
      done: total > 0 && ready === total,
    },
  ];
  return { total, ready, pct, fromTemplate: templateCount, pending, toActivate, steps };
}

/** El producto activado: activo y sin la nota de la plantilla (que ya no es cierta). */
export function activatedInput<T extends Product>(p: T): T {
  return { ...p, active: true, note: fromTemplate(p) ? undefined : p.note };
}
