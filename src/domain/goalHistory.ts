import { dailySummary, localDayKey } from './closing';
import { goalProgress } from './dailyGoal';
import type { Cents, Sale } from './types';
import { addDays } from './velocity';

/**
 * Historial de la meta diaria (bloque 92): cada día de [from, to] con su neto (el mismo de la barra de la caja:
 * vendido − devuelto ese día) frente a la meta de hoy. Días sin ventas cuentan como no cumplidos.
 * La meta guardada es una sola: si cambió, los días viejos se comparan con la de ahora (la pantalla lo dice).
 */
export interface GoalDay {
  day: string;
  netCents: Cents;
  pct: number;
  reached: boolean;
}

export interface GoalHistory {
  goalCents: Cents;
  days: GoalDay[]; // del más nuevo al más viejo
  reachedCount: number;
  bestStreak: number; // días seguidos cumplidos, la racha más larga del período
  currentStreak: number; // días seguidos cumplidos hasta el último día del período
}

export const MAX_GOAL_HISTORY_DAYS = 366;

export function goalHistory(sales: Sale[], from: string, to: string, goalCents: Cents | null, dayOf: (iso: string) => string = localDayKey): GoalHistory | null {
  if (goalCents == null || goalCents <= 0 || from > to) return null;
  const chrono: GoalDay[] = [];
  for (let d = from, i = 0; d <= to && i < MAX_GOAL_HISTORY_DAYS; d = addDays(d, 1), i++) {
    const net = dailySummary(sales, d, dayOf).netCents;
    const g = goalProgress(net, goalCents)!;
    chrono.push({ day: d, netCents: net, pct: g.pct, reached: g.reached });
  }
  let best = 0;
  let run = 0;
  for (const g of chrono) {
    run = g.reached ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return { goalCents, days: chrono.reverse(), reachedCount: chrono.filter((g) => g.reached).length, bestStreak: best, currentStreak: run };
}
