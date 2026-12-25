import { useEffect, useMemo, useRef, useState } from 'react';
import { boletaCode, boletaFromSale } from '../domain/boleta';
import { boletaLink, isPrivateOrigin } from '../domain/boletaLink';
import type { Settings } from '../domain/settings';
import type { Sale } from '../domain/types';
import { BoletaPaper, QrSvg } from '../print/BoletaPaper';
import { shareOrDownloadBoleta } from '../print/boletaImage';
import { printElement } from '../print/printElement';
import { useBackClose } from '../session/backStack';
import { Ico } from './Ico';

/**
 * La boleta al confirmar la venta (bloque 249), a pantalla completa (100 dvh): el papel con el QR de SUNAT y, para el
 * cliente, el QR «llévate tu boleta» que abre la misma boleta en su celular. En pantallas anchas se ven los dos; en el
 * celular se cambia con un botón.
 *
 * El lector USB no se pierde: si llega un código (dígitos + Enter) con la boleta abierta, se cierra y el código pasa a
 * la caja (`onClose(code)`), así la siguiente venta empieza sin tocar nada.
 */
export default function BoletaView({ sale, settings, onClose }: { sale: Sale; settings: Settings; onClose: (scanned?: string) => void }) {
  const b = useMemo(() => boletaFromSale(sale, settings), [sale, settings]);
  const [link, setLink] = useState<string | null>(null);
  const [view, setView] = useState<'boleta' | 'cliente'>('boleta');
  const [notice, setNotice] = useState<string | null>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useBackClose(true, () => onClose());

  useEffect(() => {
    let alive = true;
    void boletaLink(b, window.location.origin).then((l) => alive && setLink(l), () => alive && setLink(null));
    return () => {
      alive = false;
    };
  }, [b]);

  useEffect(() => {
    doneRef.current?.focus();
    let buffer = '';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
      } else if (/^\d$/.test(e.key)) {
        buffer += e.key;
        e.preventDefault();
      } else if (e.key === 'Enter' && buffer.length >= 4) {
        e.preventDefault();
        closeRef.current(buffer);
      } else if (e.key !== 'Enter' && e.key !== 'Tab' && e.key !== 'Shift') buffer = '';
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const code = boletaCode(b);
  const origin = globalThis.location?.origin;
  const local = !!origin && isPrivateOrigin(origin);

  return (
    <div className="boleta-scrim">
      <div className={`boleta-panel show-${view}`} role="dialog" aria-modal="true" aria-labelledby="boleta-title">
        <h2 id="boleta-title" className="boleta-heading">{`Boleta ${code}`}</h2>
        <div className="boleta-body">
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- zona con scroll: con teclado también se tiene que poder bajar (axe scrollable-region-focusable) */}
          <div className="boleta-scroll" tabIndex={0} role="region" aria-label="Boleta">
            <BoletaPaper b={b} />
          </div>
          <section className="boleta-client" aria-labelledby="boleta-client-title">
            <h3 id="boleta-client-title">Para el cliente</h3>
            {link ? <QrSvg text={link} level="L" label="QR para llevarse la boleta" className="boleta-client-qr" /> : <p>Preparando el QR…</p>}
            <p>Escanea con la cámara del celular para llevarte tu boleta.</p>
            {link && <a href={link} target="_blank" rel="noopener noreferrer">Abrir el enlace</a>}
            {local && <p className="boleta-warn">Este equipo abre la app en una dirección local: el QR solo funciona en esta misma red.</p>}
          </section>
        </div>
        {notice && <p className="boleta-notice" role="status">{notice}</p>}
        <div className="boleta-actions">
          <button type="button" className="boleta-toggle" onClick={() => setView(view === 'boleta' ? 'cliente' : 'boleta')}>
            <Ico name={view === 'boleta' ? 'qr' : 'recibo'} /> {view === 'boleta' ? 'QR para el cliente' : 'Ver boleta'}
          </button>
          <button
            type="button"
            onClick={() =>
              void shareOrDownloadBoleta(b).then(
                (r) => setNotice(r === 'compartida' ? 'Imagen lista para compartir.' : `Se descargó ${code}.jpg`),
                () => setNotice('No se pudo crear la imagen.'),
              )
            }
          >
            <Ico name="descargar" /> Imagen JPG
          </button>
          <button type="button" onClick={() => printElement(<BoletaPaper b={b} />)}><Ico name="imprimir" /> Imprimir</button>
          <button ref={doneRef} type="button" className="primary" onClick={() => onClose()}>Listo</button>
        </div>
      </div>
    </div>
  );
}
