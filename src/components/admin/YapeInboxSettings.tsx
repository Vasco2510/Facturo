import { useState } from 'react';
import { formatPEN } from '../../domain/money';
import { inboxPostUrl, yapeosOfDay } from '../../domain/yapeInbox';
import { localDayKey } from '../../domain/closing';
import { createInbox, readInboxLink, saveInboxLink, useYapeos } from '../../live/yapeInbox';

/**
 * Avisos de yapeos (bloque 267), en Equipo › Configuración: crea el buzón de este negocio y muestra la dirección y la
 * clave que se pegan en la app de reenvío del celular que recibe los Yape (guía en docs/YAPE-AVISOS.md). La clave
 * se guarda solo en este equipo.
 */
export function YapeInboxSettings() {
  const [link, setLink] = useState(readInboxLink);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const { read, error: readError } = useYapeos(link, 0, true, 15_000);
  const today = localDayKey(new Date().toISOString());
  const day = read ? yapeosOfDay(read.yapeos, today, localDayKey) : null;
  const url = link ? inboxPostUrl(location.origin, link.id) : '';

  return (
    <section className="card yape-inbox" aria-label="Avisos de yapeos">
      <h2>Avisos de yapeos</h2>
      <p className="muted">
        El celular donde llegan los Yape reenvía cada notificación a Facturo; así cada yapeo aparece en el cobro y se suma en el
        cierre de caja. Es un aviso para cuadrar: lo que vale es lo que dice la app de Yape.
      </p>
      {!link ? (
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              setLink(await createInbox());
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Activar avisos de yapeos
        </button>
      ) : (
        <>
          <label className="field">
            <span>Dirección para la app de reenvío (método POST)</span>
            <input readOnly value={url} onFocus={(e) => e.target.select()} />
          </label>
          <label className="field">
            <span>Clave (cabecera «Authorization: Bearer …»)</span>
            <input readOnly type={showKey ? 'text' : 'password'} value={link.token} onFocus={(e) => e.target.select()} />
          </label>
          <div className="row">
            <button type="button" onClick={() => setShowKey((v) => !v)}>{showKey ? 'Ocultar clave' : 'Ver clave'}</button>
            <button type="button" onClick={() => void navigator.clipboard?.writeText(url)}>Copiar dirección</button>
            <button type="button" onClick={() => void navigator.clipboard?.writeText(link.token)}>Copiar clave</button>
          </div>
          <p className="muted">
            Si la app de reenvío no deja poner cabeceras, usa la dirección con <code>?clave=</code> y la clave al final. Guía paso a paso:
            «docs/YAPE-AVISOS.md» (MacroDroid, gratis).
          </p>
          {day && (
            <p role="status">
              Hoy: <strong>{day.count}</strong> yapeo{day.count === 1 ? '' : 's'} · <strong>{formatPEN(day.totalCents)}</strong>
              {read?.lastAt ? <small className="muted"> · último aviso {new Date(read.lastAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</small> : null}
              {read && read.ignored > 0 ? <small className="muted"> · {read.ignored} aviso{read.ignored === 1 ? '' : 's'} que no eran yapeos recibidos</small> : null}
            </p>
          )}
          {readError && <p className="error">{readError}</p>}
          <button
            type="button"
            onClick={() => {
              if (!confirm('¿Desconectar este equipo del buzón? Para volver necesitarás crear otro y cambiar la app de reenvío.')) return;
              saveInboxLink(null);
              setLink(null);
            }}
          >
            Desconectar este equipo
          </button>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
