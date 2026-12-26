import { useState } from 'react';
import { QrSvg } from '../print/BoletaPaper';

/**
 * El QR pequeño del carrito en vivo (bloque 255), junto al total de la Caja. Tocarlo lo agranda para que el cliente lo
 * escanee de más lejos; otra vez lo achica.
 */
export function LiveCartQr({ link, problem }: { link: string | null; problem: string | null }) {
  const [big, setBig] = useState(false);
  if (!link) return problem ? <p className="muted live-qr-note">{problem}</p> : null;
  return (
    <div className={big ? 'live-qr big' : 'live-qr'}>
      <button type="button" className="live-qr-button" aria-expanded={big} onClick={() => setBig((b) => !b)} aria-label={big ? 'Achicar el QR de la compra en vivo' : 'Agrandar el QR de la compra en vivo'}>
        <QrSvg text={link} level="L" label="QR de la compra en vivo" className="live-qr-code" />
      </button>
      <span className="live-qr-text">
        <strong>Tu compra en vivo</strong>
        <small className="muted">El cliente lo escanea y ve lo que se pasa. Dura 60 min; si se vende, 7 días.</small>
        <a href={link} target="_blank" rel="noreferrer" className="muted live-qr-link">Abrir</a>
      </span>
    </div>
  );
}
