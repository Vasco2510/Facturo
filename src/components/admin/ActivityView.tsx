import { PageHeader } from '../facturo';
import { useEffect, useMemo, useState } from 'react';
import { ACTIVITY_KIND_LABEL, activityToCsv, activityUsers, filterActivity, type ActivityEntry, type ActivityKind } from '../../domain/activity';
import { localDayKey } from '../../domain/closing';
import { repo } from '../../data';
import { downloadText } from '../../export/download';

const daysAgo = (n: number) => localDayKey(new Date(Date.now() - n * 86_400_000).toISOString());
const when = (iso: string) => new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });
const PAGE = 200;

/** Admin › Actividad: quién hizo qué y cuándo (bloque 47). */
export function ActivityView() {
  const [all, setAll] = useState<ActivityEntry[] | null>(null);
  const [from, setFrom] = useState(() => daysAgo(6));
  const [to, setTo] = useState(() => daysAgo(0));
  const [user, setUser] = useState('');
  const [kind, setKind] = useState<ActivityKind | ''>('');
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    let alive = true;
    repo.listActivity().then((a) => alive && setAll(a));
    return () => {
      alive = false;
    };
  }, []);

  const users = useMemo(() => (all ? activityUsers(all) : []), [all]);
  const list = useMemo(() => (all && from <= to ? filterActivity(all, { from, to, user, kind }) : []), [all, from, to, user, kind]);

  return (
    <section>
      <PageHeader title="Actividad" description="Quién cambió qué y cuándo: precios, stock, anulaciones, devoluciones, descuentos, promociones, turnos, productos, configuración, PIN y restauraciones." />
      <div className="row wrap">
        <label className="field">Desde <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field">Hasta <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="field">
          Tipo{' '}
          <select value={kind} onChange={(e) => setKind(e.target.value as ActivityKind | '')}>
            <option value="">Todos</option>
            {(Object.keys(ACTIVITY_KIND_LABEL) as ActivityKind[]).map((k) => (
              <option key={k} value={k}>{ACTIVITY_KIND_LABEL[k]}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Usuario <input list="activity-users" value={user} onChange={(e) => setUser(e.target.value)} placeholder="Todos" />
        </label>
        <datalist id="activity-users">
          {users.map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>
        <button type="button" disabled={!list.length} onClick={() => downloadText(`actividad_${from}_${to}.csv`, activityToCsv(list))}>Exportar CSV</button>
      </div>
      {from > to && <p className="error">La fecha "desde" es posterior a "hasta".</p>}
      {all && from <= to && (
        <>
          <p className="muted">{list.length.toLocaleString('es-PE')} {list.length === 1 ? 'registro' : 'registros'}</p>
          <ul className="activity-list">
            {list.slice(0, shown).map((e, i) => (
              <li key={`${e.at}-${i}`}>
                <small className="muted">{when(e.at)} · {e.user}</small>
                <span><span className="badge">{ACTIVITY_KIND_LABEL[e.kind]}</span> {e.detail}</span>
              </li>
            ))}
          </ul>
          {list.length > shown && <button type="button" onClick={() => setShown((n) => n + PAGE)}>Ver más</button>}
        </>
      )}
    </section>
  );
}
