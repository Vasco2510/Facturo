/**
 * Pantalla Finanzas › Ingresos y gastos (bloque 131): filtros del libro del mes y el formulario como texto (lo que la
 * persona escribe), para que la pantalla solo muestre. Los registros y los totales salen de `finance.ts`.
 */
import {
  countsInTotals, financeProblem, FINANCE_CATEGORIES, type FinanceAccount, type FinanceCategory, type FinanceEntry, type FinanceInput,
  type FinanceKind, type LedgerEntry,
} from './finance';
import { formatPEN, parsePEN } from './money';

export interface LedgerFilter {
  month: string; // AAAA-MM
  kind?: FinanceKind;
  category?: FinanceCategory;
  account?: FinanceAccount;
  /** Mostrar también los anulados (tachados; nunca cuentan en los totales). */
  showVoided?: boolean;
  /** Solo lo escrito a mano, solo lo que entró solo, o todo. */
  origin?: 'todos' | 'manual' | 'auto';
}

export function filterLedger(ledger: readonly LedgerEntry[], f: LedgerFilter): LedgerEntry[] {
  return ledger.filter(
    (e) =>
      e.day.startsWith(f.month) &&
      (!f.kind || e.kind === f.kind) &&
      (!f.category || e.category === f.category) &&
      (!f.account || e.account === f.account) &&
      (f.showVoided || countsInTotals(e)) &&
      (!f.origin || f.origin === 'todos' || (f.origin === 'auto') === (e.auto === true)),
  );
}

/** Saldo por cuenta (ingresos − egresos) de lo filtrado que cuenta. */
export function accountNet(list: readonly LedgerEntry[]): Record<FinanceAccount, number> {
  const out: Record<FinanceAccount, number> = { caja: 0, banco: 0 };
  for (const e of list) if (countsInTotals(e)) out[e.account] += e.kind === 'ingreso' ? e.amountCents : -e.amountCents;
  return out;
}

/** Meses con algo, del más nuevo al más viejo, siempre con el mes de hoy. */
export function ledgerMonths(ledger: readonly LedgerEntry[], today: string): string[] {
  return [...new Set([today.slice(0, 7), ...ledger.map((e) => e.day.slice(0, 7))])].sort().reverse();
}

export interface FinanceForm {
  day: string;
  kind: FinanceKind;
  category: FinanceCategory | '';
  amount: string;
  account: FinanceAccount;
  note: string;
  receipt: string;
  /** Al corregir un registro que entró solo, el id automático que se reemplaza. */
  source?: string;
}

export const emptyFinanceForm = (day: string): FinanceForm => ({ day, kind: 'egreso', category: '', amount: '', account: 'caja', note: '', receipt: '' });

/** Formulario para corregir: de un registro guardado o de uno automático (que pasa a ser un registro a mano). */
export function formFromEntry(e: LedgerEntry): FinanceForm {
  return {
    day: e.day, kind: e.kind, category: e.category, amount: (e.amountCents / 100).toFixed(2), account: e.account,
    note: e.note ?? '', receipt: e.receipt ?? '', ...(e.auto ? { source: e.id } : e.source ? { source: e.source } : {}),
  };
}

/** Las categorías que se pueden elegir con el tipo marcado. */
export const categoriesFor = (kind: FinanceKind) => FINANCE_CATEGORIES.filter((c) => c.kind === kind || c.kind === 'ambos');

/** Formulario → registro, o el problema en palabras. */
export function inputFromForm(f: FinanceForm): { input: FinanceInput } | { error: string } {
  if (!f.category) return { error: 'Elige una categoría' };
  const amountCents = parsePEN(f.amount);
  if (amountCents == null) return { error: 'Escribe el monto en soles, por ejemplo 85.50' };
  const input: FinanceInput = {
    day: f.day, kind: f.kind, category: f.category, amountCents, account: f.account,
    ...(f.note.trim() ? { note: f.note } : {}), ...(f.receipt.trim() ? { receipt: f.receipt } : {}), ...(f.source ? { source: f.source } : {}),
  };
  const problem = financeProblem(input);
  return problem ? { error: problem } : { input };
}

/** Texto con signo para la lista: «+S/ 10.00» / «−S/ 85.50». */
export const signedAmount = (e: Pick<LedgerEntry, 'kind' | 'amountCents'>) => `${e.kind === 'ingreso' ? '+' : '−'}${formatPEN(e.amountCents)}`;

/** Cómo se describe la historia de un registro guardado. */
export function entryHistoryText(e: FinanceEntry): string | null {
  const parts: string[] = [];
  if (e.history?.length) parts.push(`corregido ${e.history.length} ${e.history.length === 1 ? 'vez' : 'veces'} (antes ${formatPEN(e.history.at(-1)!.before.amountCents)})`);
  if (e.voided) parts.push(`anulado por ${e.voided.user}: ${e.voided.reason}`);
  return parts.length ? parts.join(' · ') : null;
}
