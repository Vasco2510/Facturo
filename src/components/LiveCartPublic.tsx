import { useEffect, useState } from 'react';
import { LIVE_POLL_MS, LIVE_STATUS_TEXT, liveExpiryText, liveIdFromHash, type LiveView } from '../domain/liveCart';
import { formatPEN } from '../domain/money';

type Load = { kind: 'cargando' } | { kind: 'listo'; view: LiveView } | { kind: 'error'; message: string };

const qtyText = (q: number, unit: 'und' | 'kg') => (unit === 'kg' ? `${q.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')} kg` : String(q));

/**
 * Lo que ve el cliente al escanear el QR de la Caja (bloque 255): su compra mientras se pasa, sin ingresar a la app.
 * Pregunta cada 2,5 s si hubo cambios (solo con la pestaña a la vista, y nunca después de confirmada o cancelada).
 */
export default function LiveCartPublic({ hash }: { hash: string }) {
  const id = liveIdFromHash(hash);
  const [load, setLoad] = useState<Load>(id ? { kind: 'cargando' } : { kind: 'error', message: 'El enlace no es válido.' });
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!id) return;
    let alive = true;
    let version = -1;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      if (!alive || done) return;
      if (document.visibilityState === 'visible') {
        try {
          const r = await fetch(`/api/vivo/${id}?v=${version}`, { cache: 'no-store' });
          const j = (await r.json()) as (LiveView & { same?: boolean }) | { error?: string };
          if (!alive) return;
          if (!r.ok) {
            done = r.status === 404 || r.status === 410;
            setLoad({ kind: 'error', message: ('error' in j && j.error) || 'No se pudo leer la compra.' });
          } else if (!('same' in j && j.same)) {
            const view = j as LiveView;
            version = view.version;
            done = view.status !== 'abierta';
            setLoad({ kind: 'listo', view });
          }
        } catch {
          /* sin red: se vuelve a intentar */
        }
        setNow(Date.now());
      }
      if (alive && !done) timer = setTimeout(() => void tick(), LIVE_POLL_MS);
    };
    void tick();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !done && alive) {
        if (timer) clearTimeout(timer);
        void tick();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [id]);

  if (load.kind === 'cargando') {
    return (
      <main className="live-public">
        <p className="muted" role="status">Cargando tu compra…</p>
      </main>
    );
  }
  if (load.kind === 'error') {
    return (
      <main className="live-public">
        <h1>No se pudo abrir la compra</h1>
        <p>{load.message}</p>
      </main>
    );
  }
  const { view } = load;
  const snap = view.snapshot;
  const lines = snap?.lines ?? [];
  return (
    <main className="live-public">
      <div className="live-public-head">
        <h1>{snap?.businessName || 'Tu compra'}</h1>
        <p className={`live-status live-${view.status}`} role="status">
          {LIVE_STATUS_TEXT[view.status]}
          {view.confirmation ? ` · Venta #${view.confirmation.saleNumber}` : ''}
        </p>
      </div>
      {lines.length === 0 ? (
        <p className="muted">Todavía no se pasó ningún producto.</p>
      ) : (
        <ul className="live-lines" aria-label="Productos">
          {lines.map((l, i) => (
            <li key={i}>
              <span className="live-line-name">
                {l.name}
                <small className="muted">
                  {qtyText(l.quantity, l.unit)} × {formatPEN(l.unitPriceCents)}
                  {l.note ? ` · ${l.note}` : ''}
                </small>
              </span>
              <strong>{formatPEN(l.totalCents)}</strong>
            </li>
          ))}
        </ul>
      )}
      {snap && snap.discountCents > 0 && (
        <p className="live-row"><span>Descuento</span><span>−{formatPEN(snap.discountCents)}</span></p>
      )}
      <p className="live-row live-total"><span>Total</span><strong>{formatPEN(snap?.totalCents ?? 0)}</strong></p>
      {view.confirmation?.boletaLink && (
        <a className="live-boleta" href={view.confirmation.boletaLink}>Ver mi boleta</a>
      )}
      <p className="muted live-expiry">{liveExpiryText(view, now)}</p>
      {view.status === 'abierta' && <p className="muted">Se actualiza solo mientras tengas esta página abierta.</p>}
    </main>
  );
}
