import { describe, expect, it } from 'vitest';
import { checkAdvice, rulesAdvice, runAdvice, usageFor, type AdviceProvider, type AdviceSummary } from './aiAdvice';
import { adviceCards, adviceReducer, adviceTally, visibleCards } from './weeklyAdvice';

const SUMMARY: AdviceSummary = {
  today: '2026-12-28',
  facts: [
    { id: 'f1', kind: 'vencido', text: 'Yogurt: 6 vencidos desde el 2026-12-26', why: 'Retirar del estante.', action: 'Retirar 6 de Yogurt vencido', score: 100, screen: 'inventario' },
    { id: 'f2', kind: 'agotarse', text: 'Inca Kola 500 ml: quedan 5 y se acaba en 2 días', why: 'Se pierden ventas.', action: 'Pedir 4 cajas (48 und.) de Inca Kola 500 ml', score: 80, screen: 'semana' },
    { id: 'f3', kind: 'por_vencer', text: 'Yogurt fresa: 4 vencen en 3 días', why: 'Una oferta lo vende.', action: 'Poner en oferta Yogurt fresa antes del 2026-12-31', score: 74, screen: 'ofertas' },
  ],
};

describe('recomendación de la semana', () => {
  it('«Sin IA»: las acciones de las reglas, con sus cifras, todas por decidir', () => {
    const cards = adviceCards(rulesAdvice(SUMMARY));
    expect(cards.map((c) => [c.action, c.screen, c.status, c.whySource])).toEqual([
      ['Retirar 6 de Yogurt vencido', 'inventario', 'pendiente', 'reglas'],
      ['Pedir 4 cajas (48 und.) de Inca Kola 500 ml', 'semana', 'pendiente', 'reglas'],
      ['Poner en oferta Yogurt fresa antes del 2026-12-31', 'ofertas', 'pendiente', 'reglas'],
    ]);
  });

  it('con el proveedor falso: la IA reordena y explica, la acción sigue siendo la de las reglas', async () => {
    const fake: AdviceProvider = { label: 'Falsa', pricePerMTok: { input: 0, output: 0 }, advise: async () => ({ json: { consejos: [{ id: 'f3', porque: 'Vence pronto y aún se puede vender.' }, { id: 'f1', porque: 'No se vende vencido.' }] } }) };
    const r = await runAdvice(SUMMARY, fake, { usage: usageFor(null, '2026-12'), budget: { monthlyCapUsd: 1, maxQueries: 5 } });
    const cards = adviceCards(r.items);
    expect(cards.map((c) => [c.id, c.action, c.why, c.whySource])).toEqual([
      ['f3', 'Poner en oferta Yogurt fresa antes del 2026-12-31', 'Vence pronto y aún se puede vender.', 'ia'],
      ['f1', 'Retirar 6 de Yogurt vencido', 'No se vende vencido.', 'ia'],
    ]);
  });

  it('aceptar, editar, descartar y deshacer', () => {
    let cards = adviceCards(checkAdvice({ consejos: [{ id: 'f1' }, { id: 'f2' }, { id: 'f3' }] }, SUMMARY)!);
    cards = adviceReducer(cards, { type: 'editar', id: 'f2', action: '  Pedir 3 cajas   de Inca Kola ' });
    expect(cards[1]).toMatchObject({ action: 'Pedir 3 cajas de Inca Kola', edited: true });
    expect(adviceReducer(cards, { type: 'editar', id: 'f2', action: '   ' })).toEqual(cards);
    expect(adviceReducer(cards, { type: 'editar', id: 'f2', action: 'x'.repeat(161) })).toEqual(cards);
    cards = adviceReducer(cards, { type: 'aceptar', id: 'f1' });
    cards = adviceReducer(cards, { type: 'descartar', id: 'f3' });
    expect(visibleCards(cards).map((c) => [c.id, c.status])).toEqual([['f2', 'pendiente'], ['f1', 'aceptada']]);
    expect(adviceTally(cards)).toEqual({ pendiente: 1, aceptada: 1, descartada: 1 });
    cards = adviceReducer(cards, { type: 'deshacer', id: 'f3' });
    expect(visibleCards(cards).map((c) => c.id)).toEqual(['f2', 'f3', 'f1']);
  });
});
