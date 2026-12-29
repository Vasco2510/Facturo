/**
 * Tope, contador y tipos de los proveedores de consejos de la IA (bloque 168), aparte de `aiAdvice.ts` para que Configuración › Asistente no cargue la lógica
 * del Almacén.
 */

/** Uso del mes en este equipo (contador de consultas y gasto estimado). */
export interface AdviceUsage {
  /** AAAA-MM de Lima. */
  month: string;
  queries: number;
  /** Gasto estimado en micro dólares (enteros: sin errores de redondeo). */
  spentMicroUsd: number;
}

export interface AdviceBudget {
  /** Tope de gasto del mes en dólares (0 = sin gasto: solo proveedores gratis). */
  monthlyCapUsd: number;
  /** Tope de consultas del mes. */
  maxQueries: number;
}

export const DEFAULT_ADVICE_BUDGET: AdviceBudget = { monthlyCapUsd: 1, maxQueries: 200 };

export function usageFor(usage: AdviceUsage | null | undefined, month: string): AdviceUsage {
  return usage && usage.month === month ? usage : { month, queries: 0, spentMicroUsd: 0 };
}

/** Por qué no se pudo usar la IA. */
export type AdviceFailure = 'sin_internet' | 'tope' | 'sin_clave' | 'sesion' | 'invalida' | 'error';

export class AdviceError extends Error {
  constructor(public readonly kind: AdviceFailure, message: string) {
    super(message);
    this.name = 'AdviceError';
  }
}

export interface AdviceAnswer {
  /** El JSON tal como vino (sin validar). */
  json: unknown;
  /** Tokens usados, si el proveedor los dice (para estimar el gasto). */
  tokensIn?: number;
  tokensOut?: number;
}

export interface AdviceProvider {
  readonly label: string;
  /** Precio en dólares por millón de tokens (entrada, salida), para el tope de gasto; 0 = gratis o lo cuenta el servidor. */
  readonly pricePerMTok: { input: number; output: number };
  advise(system: string, prompt: string): Promise<AdviceAnswer>;
}

/** ¿Se puede hacer otra consulta este mes? Texto del tope alcanzado o null. */
export function budgetProblem(usage: AdviceUsage, budget: AdviceBudget): string | null {
  if (usage.queries >= budget.maxQueries) return `Se llegó al tope de ${budget.maxQueries} consultas de IA este mes`;
  // Con tope 0 solo pasan los proveedores gratis (los que no suman gasto).
  if (usage.spentMicroUsd > 0 && usage.spentMicroUsd >= Math.round(budget.monthlyCapUsd * 1_000_000)) {
    return `Se llegó al tope de gasto de US$ ${budget.monthlyCapUsd.toFixed(2)} este mes`;
  }
  return null;
}

/** Gasto estimado de una respuesta, en micro dólares. */
export function answerCostMicroUsd(answer: AdviceAnswer, price: AdviceProvider['pricePerMTok']): number {
  return Math.round((answer.tokensIn ?? 0) * price.input + (answer.tokensOut ?? 0) * price.output);
}
