import { useEffect, useState } from 'react';
import { openAccess } from '../../data';
import { OPEN_ACCESS_TEXT } from '../../domain/openAccess';
import { useSession } from '../../session/SessionContext';

/** Equipo › Configuración (bloque 245): el dueño prende o apaga el acceso abierto. Solo con la nube. */
export function OpenAccessCard() {
  const me = useSession().user;
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    openAccess?.get().then(
      (v) => alive && setOn(v),
      (e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, []);
  if (!openAccess || me?.role !== 'owner') return null;
  return (
    <section className="card" aria-labelledby="acceso-abierto">
      <h3 id="acceso-abierto">{OPEN_ACCESS_TEXT.title}</h3>
      {on === null && !error && <p className="muted">Leyendo…</p>}
      {on !== null && (
        <>
          <label className="row">
            <input
              type="checkbox"
              checked={on}
              disabled={busy}
              onChange={async (e) => {
                const want = e.target.checked;
                setBusy(true);
                setError(null);
                try {
                  setOn(await openAccess!.set(want));
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                } finally {
                  setBusy(false);
                }
              }}
            />
            <span>Las cuentas nuevas entran solas como vendedor</span>
          </label>
          <p className={on ? 'warn-text' : 'muted'}>{on ? OPEN_ACCESS_TEXT.on : OPEN_ACCESS_TEXT.off}</p>
          {on && <p className="warn-text">{OPEN_ACCESS_TEXT.warn}</p>}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
