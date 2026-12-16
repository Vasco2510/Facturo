import { formatPEN } from './money';
import type { Cents } from './types';

/** Meta de venta del día (bloque 73): opcional; se compara con lo vendido neto del día (vendido − devuelto). */
export const MAX_DAILY_GOAL_CENTS = 100_000_000; // S/ 1 000 000

export function normalizeGoal(v: unknown): Cents | null {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= MAX_DAILY_GOAL_CENTS ? v : null;
}

export function goalProblem(v: Cents | null): string | null {
  if (v == null) return null;
  return normalizeGoal(v) == null ? 'La meta del día debe ser un monto mayor a cero (hasta S/ 1 000 000)' : null;
}

export interface GoalProgress {
  goalCents: Cents;
  doneCents: Cents;
  leftCents: Cents; // 0 si ya se llegó
  pct: number; // entero, puede pasar de 100
  barPct: number; // para la barra: de 0 a 100
  reached: boolean;
}

export function goalProgress(netCents: Cents, goalCents: Cents | null): GoalProgress | null {
  if (goalCents == null || goalCents <= 0) return null;
  const done = Math.max(0, netCents);
  const pct = Math.floor((done / goalCents) * 100);
  return { goalCents, doneCents: done, leftCents: Math.max(0, goalCents - done), pct, barPct: Math.min(100, pct), reached: done >= goalCents };
}

export function goalText(g: GoalProgress): string {
  return g.reached
    ? `Meta del día cumplida: ${formatPEN(g.doneCents)} de ${formatPEN(g.goalCents)} (${g.pct} %)`
    : `Meta del día: ${formatPEN(g.doneCents)} de ${formatPEN(g.goalCents)} (${g.pct} %) · faltan ${formatPEN(g.leftCents)}`;
}
