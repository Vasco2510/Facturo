import { useMemo, useState } from 'react';
import { askAdvice, createAdviceProvider } from '../../data/aiClient';
import type { ModuleSection } from '../../domain/access';
import { almacenSummary, FACT_LABEL, rulesAdvice, type AlmacenSummaryInput } from '../../domain/aiAdvice';
import { localDayKey } from '../../domain/closing';
import { ADVICE_ACTION_MAX, adviceCards, adviceReducer, adviceTally, SCREEN_LABEL, visibleCards, type AdviceCard, type AdviceEvent } from '../../domain/weeklyAdvice';

/**
 * Recomendación de la semana (bloque 169) dentro de Almacén › Resumen. Empieza con «Sin IA» (las reglas, al instante y
 * sin internet); si este equipo eligió un asistente, «Ordenar con la IA» le pide el orden y el porqué. Aceptar abre la
 * pantalla donde se hace la acción: nada cambia solo.
 */
export function WeeklyAdvice({ input, onGo, allowed }: { input: AlmacenSummaryInput; onGo?: (s: ModuleSection) => void; allowed: readonly ModuleSection[] }) {
  const summary = useMemo(() => almacenSummary(input), [input]);
  const [cards, setCards] = useState<AdviceCard[]>(() => adviceCards(rulesAdvice(summary)));
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hasAi = useMemo(() => createAdviceProvider() != null, []);

  async function askAi() {
    setBusy(true);
    try {
      const r = await askAdvice(summary, localDayKey(new Date().toISOString()).slice(0, 7));
      setCards(adviceCards(r.items));
      setNotice(r.notice ?? null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="weekly-advice" aria-label="Recomendación de la semana">
      <h2>Recomendación de la semana</h2>
      <p className="muted">
        Lo que conviene atender primero, con su porqué. Las cifras salen de tu tienda. Aceptar abre la pantalla donde lo haces; nada
        cambia solo.
      </p>
      {hasAi && summary.facts.length > 0 && (
        <div className="row">
          <button type="button" onClick={() => void askAi()} disabled={busy}>{busy ? 'Pidiendo a la IA…' : 'Ordenar con la IA'}</button>
        </div>
      )}
      {notice && <p className="muted" role="status">{notice}</p>}
      <WeeklyAdviceList cards={cards} dispatch={(e) => setCards((c) => adviceReducer(c, e))} onGo={onGo} allowed={allowed} />
    </section>
  );
}

/** La lista con sus botones (separada para la prueba de humo). */
export function WeeklyAdviceList({ cards, dispatch, onGo, allowed }: { cards: AdviceCard[]; dispatch: (e: AdviceEvent) => void; onGo?: (s: ModuleSection) => void; allowed: readonly ModuleSection[] }) {
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const tally = adviceTally(cards);
  if (!cards.length) return <p className="muted">Esta semana no hay nada urgente en el almacén.</p>;
  const shown = visibleCards(cards);
  return (
    <>
      <ol className="advice-list">
        {shown.map((c) => {
          const canOpen = !!onGo && allowed.includes(c.screen);
          return (
            <li key={c.id} className={c.status === 'aceptada' ? 'done' : undefined}>
              <p><small className="muted">{FACT_LABEL[c.kind]}</small> <strong>{c.action}</strong>{c.edited && <small className="muted"> (editado)</small>}</p>
              <p className="muted">{c.fact}</p>
              <p>{c.why}{c.whySource === 'ia' && <small className="muted"> (IA)</small>}</p>
              {editing?.id === c.id ? (
                <div className="row wrap">
                  <input aria-label={`Acción: ${c.action}`} value={editing.text} maxLength={ADVICE_ACTION_MAX} onChange={(e) => setEditing({ id: c.id, text: e.target.value })} />
                  <button type="button" className="primary" onClick={() => { dispatch({ type: 'editar', id: c.id, action: editing.text }); setEditing(null); }}>Guardar</button>
                  <button type="button" onClick={() => setEditing(null)}>Cancelar</button>
                </div>
              ) : c.status === 'aceptada' ? (
                <div className="row wrap">
                  <span className="ok-text">Aceptada</span>
                  {canOpen && <button type="button" onClick={() => onGo!(c.screen)}>{SCREEN_LABEL[c.screen]}</button>}
                  <button type="button" onClick={() => dispatch({ type: 'deshacer', id: c.id })}>Deshacer</button>
                </div>
              ) : (
                <div className="row wrap">
                  <button type="button" className="primary" onClick={() => { dispatch({ type: 'aceptar', id: c.id }); if (canOpen) onGo!(c.screen); }}>
                    {canOpen ? `Aceptar y ${SCREEN_LABEL[c.screen].toLowerCase()}` : 'Aceptar'}
                  </button>
                  <button type="button" onClick={() => setEditing({ id: c.id, text: c.action })}>Editar</button>
                  <button type="button" onClick={() => dispatch({ type: 'descartar', id: c.id })}>Descartar</button>
                </div>
              )}
              {!canOpen && c.status === 'aceptada' && <small className="muted">Pídelo a quien tenga permiso para esa pantalla.</small>}
            </li>
          );
        })}
      </ol>
      <p className="muted">{`${tally.pendiente} por decidir · ${tally.aceptada} aceptadas · ${tally.descartada} descartadas`}</p>
    </>
  );
}
