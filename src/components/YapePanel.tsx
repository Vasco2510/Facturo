import { useEffect, useRef, useState } from 'react';
import { QrSvg } from '../print/BoletaPaper';
import { formatPEN } from '../domain/money';
import { yapePanel, type YapeSettings } from '../domain/yapeQr';
import { matchingYapeo, yapeoReference, type Yapeo } from '../domain/yapeInbox';
import { readInboxLink, useYapeos } from '../live/yapeInbox';

/** Desde cuándo se buscan yapeos para este cobro: el cliente a veces yapea antes de que se elija Yape. */
const LOOK_BACK_MS = 2 * 60_000;

/**
 * Panel del cobro con Yape (bloque 266): el QR de la tienda grande (negro sobre blanco fijo, como el papel), el monto,
 * el número y el titular. Se carga aparte (`lazy`) para que la Caja no baje el codificador de QR hasta elegir Yape.
 * Bloque 267: con el buzón de yapeos activo en este equipo, espera el aviso del celular y avisa cuando llega un
 * yapeo de ese monto (`onMatch` llena la referencia de la venta).
 */
export default function YapePanel({ yape, amountText, amountCents, onMatch }: { yape: YapeSettings; amountText: string; amountCents?: number; onMatch?: (y: Yapeo, reference: string) => void }) {
  const p = yapePanel(yape, amountText);
  const ref = useRef<HTMLElement>(null);
  // Al elegir Yape, el QR entra a la vista (en el celular queda debajo de los botones de medio de pago).
  useEffect(() => {
    void ref.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, []);
  const [link] = useState(readInboxLink);
  const [since] = useState(() => Date.now() - LOOK_BACK_MS);
  const listen = !!link && amountCents != null && amountCents > 0;
  const { read } = useYapeos(link, since, listen);
  const match = read && amountCents != null ? matchingYapeo(read.yapeos, amountCents, since) : null;
  const other = read && !match ? read.yapeos[read.yapeos.length - 1] : undefined;
  const told = useRef<string | null>(null);
  useEffect(() => {
    if (match && told.current !== match.id) {
      told.current = match.id;
      onMatch?.(match, yapeoReference(match));
    }
  }, [match, onMatch]);

  return (
    <section ref={ref} className="yape-panel" aria-label="Cobro con Yape">
      <p className="yape-amount">{p.title}</p>
      {yape.qrText && <QrSvg text={yape.qrText} level="M" label="QR de Yape de la tienda" className="qr yape-qr" />}
      {(p.phone || p.holder) && (
        <p className="yape-who">
          {p.phone && <strong>{p.phone}</strong>}
          {p.holder && <span>{p.holder}</span>}
        </p>
      )}
      {listen && (
        <p className={match ? 'yape-heard ok' : 'yape-heard muted'} role="status">
          {match
            ? `Llegó ${formatPEN(match.amountCents)}${match.name ? ` de ${match.name}` : ''}${match.code ? ` · código ${match.code}` : ''}. Confírmalo en Yape.`
            : other
              ? `Llegó un yapeo de ${formatPEN(other.amountCents)}${other.name ? ` de ${other.name}` : ''}: no es el monto de esta venta.`
              : 'Esperando el aviso del yapeo…'}
        </p>
      )}
      <ol className="yape-steps">
        {p.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    </section>
  );
}
