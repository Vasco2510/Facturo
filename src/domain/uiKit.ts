import { parsePEN } from './money';
import type { Cents } from './types';

/**
 * Lógica pura de los componentes de Facturo (bloque 202, `src/components/facturo/`). Sin React: se prueba en node.
 */

// ───────────── Field: etiqueta + ayuda + error ─────────────

export interface FieldIds {
  inputId: string;
  helpId: string;
  errorId: string;
  /** Para `aria-describedby`: el error primero (se lee antes) y luego la ayuda; undefined si no hay ninguno. */
  describedBy: string | undefined;
  invalid: boolean;
}

/** Ids enlazados de un campo: así el lector de pantalla dice la etiqueta, el error y la ayuda del control. */
export function fieldIds(id: string, opts: { help?: boolean; error?: string | null }): FieldIds {
  const helpId = `${id}-ayuda`;
  const errorId = `${id}-error`;
  const invalid = !!opts.error;
  const parts = [invalid ? errorId : null, opts.help ? helpId : null].filter((x): x is string => !!x);
  return { inputId: id, helpId, errorId, describedBy: parts.length ? parts.join(' ') : undefined, invalid };
}

// ───────────── MoneyInput: soles con IGV, guardados en céntimos ─────────────

export interface MoneyRules {
  required?: boolean;
  minCents?: Cents;
  maxCents?: Cents;
}

export interface MoneyRead {
  cents: Cents | null;
  error: string | null;
}

/** Lo escrito → céntimos con `parsePEN` («12.5», «12,50», «S/ 12.50»), o el problema en español. */
export function readMoney(text: string, rules: MoneyRules = {}): MoneyRead {
  const t = text.trim();
  if (!t) return { cents: null, error: rules.required ? 'Escribe un monto' : null };
  const cents = parsePEN(t);
  if (cents == null) return { cents: null, error: 'Monto inválido: usa números, por ejemplo 12.50' };
  if (rules.minCents != null && cents < rules.minCents) return { cents, error: `Debe ser al menos S/ ${(rules.minCents / 100).toFixed(2)}` };
  if (rules.maxCents != null && cents > rules.maxCents) return { cents, error: `Debe ser como mucho S/ ${(rules.maxCents / 100).toFixed(2)}` };
  return { cents, error: null };
}

/** Céntimos → texto de la casilla («12.50»; vacío si no hay monto). */
export function moneyText(cents: Cents | null): string {
  return cents == null ? '' : (cents / 100).toFixed(2);
}

/** Mientras se escribe: solo dígitos y un separador decimal con hasta 2 decimales (se puede pegar «S/ 1,234.5»). */
export function typingMoney(text: string): string {
  const t = text.replace(/^\s*S\/\s*/i, '').replace(/[^\d.,]/g, '');
  const sep = t.search(/[.,](?=\d{0,2}$)/);
  if (sep < 0) return t.replace(/[.,]/g, '');
  return t.slice(0, sep).replace(/[.,]/g, '') + '.' + t.slice(sep + 1);
}

// ───────────── DataTable sencilla ─────────────

export type SortDir = 'asc' | 'desc';
export type SortValue = string | number | null | undefined;

/** Ordena sin cambiar la lista original; vacíos al final, textos con reglas del español, empates en el orden de llegada. */
export function sortRows<T>(rows: readonly T[], value: (row: T) => SortValue, dir: SortDir): T[] {
  const sign = dir === 'asc' ? 1 : -1;
  return rows
    .map((row, i) => ({ row, i, v: value(row) }))
    .sort((a, b) => {
      const ea = a.v == null || a.v === '';
      const eb = b.v == null || b.v === '';
      if (ea || eb) return ea === eb ? a.i - b.i : ea ? 1 : -1;
      const c = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v), 'es', { numeric: true, sensitivity: 'base' });
      return c !== 0 ? c * sign : a.i - b.i;
    })
    .map((x) => x.row);
}

/** Tocar una columna: la misma alterna asc/desc; otra empieza en asc. */
export function nextSort(current: { key: string; dir: SortDir } | null, key: string): { key: string; dir: SortDir } {
  return current && current.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' };
}

/** `aria-sort` de una cabecera. */
export function ariaSort(current: { key: string; dir: SortDir } | null, key: string): 'ascending' | 'descending' | 'none' {
  return current?.key === key ? (current.dir === 'asc' ? 'ascending' : 'descending') : 'none';
}

// ───────────── StatusBadge ─────────────

export type StatusTone = 'ok' | 'aviso' | 'error' | 'info' | 'neutro';

/** Estados de Facturo → tono y texto. Un estado desconocido sale neutro con su propio texto. */
export const STATUS: Record<string, { tone: StatusTone; label: string }> = {
  activo: { tone: 'ok', label: 'Activo' },
  inactivo: { tone: 'neutro', label: 'Inactivo' },
  borrador: { tone: 'info', label: 'Borrador' },
  aplicado: { tone: 'ok', label: 'Aplicado' },
  anulado: { tone: 'error', label: 'Anulado' },
  vencido: { tone: 'error', label: 'Vencido' },
  por_vencer: { tone: 'aviso', label: 'Por vencer' },
  sin_stock: { tone: 'error', label: 'Sin stock' },
  stock_bajo: { tone: 'aviso', label: 'Stock bajo' },
  pagado: { tone: 'ok', label: 'Pagado' },
  pendiente: { tone: 'aviso', label: 'Pendiente' },
};

export function statusOf(status: string): { tone: StatusTone; label: string } {
  return STATUS[status] ?? { tone: 'neutro', label: status.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) };
}
