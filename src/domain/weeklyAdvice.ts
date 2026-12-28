/**
 * Recomendación de la semana (bloque 169, Almacén › Resumen): la lista corta de acciones del asistente (`aiAdvice.ts`)
 * con su porqué. Cada acción se acepta (abre la pantalla donde se hace: la IA nunca la hace sola), se edita (el texto de
 * la acción, para anotarla a gusto) o se descarta. Lógica pura: la pantalla solo guarda el estado de la lista.
 */
import type { AdviceItem, AdviceScreen, FactKind } from './aiAdvice';

export type AdviceStatus = 'pendiente' | 'aceptada' | 'descartada';

export interface AdviceCard {
  /** Id del hecho («f1»…). */
  id: string;
  kind: FactKind;
  /** El hecho con sus cifras (de las reglas). */
  fact: string;
  /** La acción propuesta (editable). */
  action: string;
  why: string;
  whySource: 'ia' | 'reglas';
  screen: AdviceScreen;
  status: AdviceStatus;
  edited: boolean;
}

export const ADVICE_ACTION_MAX = 160;

/** Botón que abre la pantalla de cada acción. */
export const SCREEN_LABEL: Record<AdviceScreen, string> = {
  semana: 'Abrir el pedido de la semana',
  inventario: 'Abrir vencimientos',
  ofertas: 'Abrir ofertas',
};

export function adviceCards(items: readonly AdviceItem[]): AdviceCard[] {
  return items.map((i) => ({
    id: i.fact.id, kind: i.fact.kind, fact: i.fact.text, action: i.fact.action, why: i.why, whySource: i.whySource,
    screen: i.fact.screen, status: 'pendiente', edited: false,
  }));
}

export type AdviceEvent =
  | { type: 'aceptar'; id: string }
  | { type: 'descartar'; id: string }
  | { type: 'editar'; id: string; action: string }
  | { type: 'deshacer'; id: string };

/** Aplica lo que hizo la persona. Una edición vacía o demasiado larga no cambia nada. */
export function adviceReducer(cards: readonly AdviceCard[], e: AdviceEvent): AdviceCard[] {
  return cards.map((c) => {
    if (c.id !== e.id) return c;
    switch (e.type) {
      case 'aceptar': return { ...c, status: 'aceptada' };
      case 'descartar': return { ...c, status: 'descartada' };
      case 'deshacer': return { ...c, status: 'pendiente' };
      case 'editar': {
        const action = e.action.replace(/\s+/g, ' ').trim();
        if (!action || action.length > ADVICE_ACTION_MAX || action === c.action) return c;
        return { ...c, action, edited: true };
      }
    }
  });
}

/** Lo que queda por decidir primero, luego lo aceptado; lo descartado se esconde. */
export function visibleCards(cards: readonly AdviceCard[]): AdviceCard[] {
  const rank = (s: AdviceStatus) => (s === 'pendiente' ? 0 : 1);
  return cards.filter((c) => c.status !== 'descartada').map((c, i) => ({ c, i })).sort((a, b) => rank(a.c.status) - rank(b.c.status) || a.i - b.i).map((x) => x.c);
}

export function adviceTally(cards: readonly AdviceCard[]): Record<AdviceStatus, number> {
  const t: Record<AdviceStatus, number> = { pendiente: 0, aceptada: 0, descartada: 0 };
  for (const c of cards) t[c.status]++;
  return t;
}
